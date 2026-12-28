// False-positive benchmark: runs the built Vue Doctor against pinned public Nuxt/Vite apps and
// reports per-rule finding counts. See benchmarks/README.md.
//
//   node scripts/benchmark/benchmark.mjs [--repo <id>]... [--dead-code] [--write] [--output <file>]
//                                        [--compare] [--baseline <file>] [--summary]
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  DEFAULT_TOLERANCE,
  compareResults,
  countFindingsByRule,
  findRegressions,
  renderComparison,
  renderRegressions,
  renderRuleTable,
  parseShard,
  renderSummaryTable,
  resolveScanDirectory,
  selectShard,
  sumCounts,
  addWithheld,
  countVisibleSeverities,
  splitSecretRules,
  summarizeReport,
  validateRepos,
  withRetries,
} from "./lib.mjs";

const PACKAGE_DIRECTORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const BENCHMARKS_DIRECTORY = path.resolve(PACKAGE_DIRECTORY, "..", "..", "benchmarks");
const CLI_PATH = path.join(PACKAGE_DIRECTORY, "dist", "cli.js");
const RESULTS_FORMAT = "vue-doctor/benchmark@1";

const USAGE = `Usage: node scripts/benchmark/benchmark.mjs [options]

  --repo <id>        Only run this repo from benchmarks/repos.json (repeatable)
  --repos-file <file> Corpus mode: scan the repos of this file instead of benchmarks/repos.json (no baseline, no per-rule table)
  --shard <i>/<n>    Only the i-th of n round-robin slices of the repos (1-based)
  --cleanup          Delete each checkout after its scan (keeps the disk small on big corpora)
  --dead-code        Also run knip: installs each repo's dependencies first (slow, needs network)
  --write            Write the results to benchmarks/results.json (the committed baseline)
  --output <file>    Write the results to this file instead
  --compare          Print the per-rule delta vs. the committed results and exit 1 on a regression
  --baseline <file>  Compare against this results file instead of benchmarks/results.json
  --no-gate          With --compare: print the delta but never fail on a regression
  --max-increase <n> Regression gate: findings a rule may rise by (default ${DEFAULT_TOLERANCE.absolute})
  --max-increase-percent <n>
                     Regression gate: share of the baseline total a rule may rise by (default ${DEFAULT_TOLERANCE.relative * 100})
  --summary          Append the markdown tables to $GITHUB_STEP_SUMMARY when set
  -h, --help         Show this help

Environment: BENCHMARK_DIR  cache directory for the fetched repos (default: <os tmpdir>/vue-doctor-benchmark)
`;

const log = (message) => process.stderr.write(`${message}\n`);

/** Runs a command with an argv array (never through a shell string); resolves with its exit code. */
const run = (command, args, options = {}) =>
  new Promise((resolve, reject) => {
    // `shell` is only for the package-manager shims on Windows (`pnpm.cmd`); the arguments are constants.
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "inherit"], shell: options.shell === true, ...options });
    child.on("error", reject);
    // A scan killed by the timeout closes with a null code and a signal.
    child.on("close", (code, signal) => (signal ? reject(new Error(`killed by ${signal} (timeout)`)) : resolve(code ?? 1)));
  });

/** A single repo scan is killed after this long; a hung scan is a finding, not something to wait for. */
const SCAN_TIMEOUT_MS = 20 * 60 * 1000;

/** A failed `git fetch` is retried this many times, after these pauses. */
const FETCH_RETRIES = 2;
const FETCH_BACKOFF_MS = [2000, 5000];

const git = (cwd, args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf-8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr || result.error}`);
  return result.stdout.trim();
};

/** Shallow-fetches exactly the pinned commit into `directory` (reused when it is already checked out). */
const fetchRepo = async (repo, directory) => {
  const isCheckedOut = () => {
    try {
      return fs.existsSync(path.join(directory, ".git")) && git(directory, ["rev-parse", "HEAD"]) === repo.sha;
    } catch {
      return false;
    }
  };
  if (isCheckedOut()) {
    log(`[${repo.id}] using cached checkout of ${repo.sha.slice(0, 8)}`);
    return;
  }
  log(`[${repo.id}] fetching ${repo.sha.slice(0, 8)} from ${repo.url}`);
  fs.rmSync(directory, { recursive: true, force: true });
  fs.mkdirSync(directory, { recursive: true });
  git(directory, ["init", "--quiet"]);
  // Only the network step is retried (a transient failure must not fail the whole job); scans are never retried.
  await withRetries(async () => git(directory, ["fetch", "--quiet", "--depth", "1", repo.url, repo.sha]), {
    retries: FETCH_RETRIES,
    delaysMs: FETCH_BACKOFF_MS,
    onRetry: (error, attempt) => log(`[${repo.id}] fetch failed (${String(error.message).split("\n")[0]}); retry ${attempt}/${FETCH_RETRIES}`),
  });
  git(directory, ["-c", "advice.detachedHead=false", "checkout", "--quiet", "FETCH_HEAD"]);
  if (git(directory, ["rev-parse", "HEAD"]) !== repo.sha) throw new Error(`Fetched commit of ${repo.id} does not match the pinned SHA.`);
};

const PACKAGE_MANAGERS = [
  { lockfile: "pnpm-lock.yaml", command: "pnpm", args: ["install", "--frozen-lockfile", "--ignore-scripts"] },
  { lockfile: "yarn.lock", command: "yarn", args: ["install", "--frozen-lockfile", "--ignore-scripts"] },
  { lockfile: "package-lock.json", command: "npm", args: ["ci", "--ignore-scripts", "--no-audit", "--no-fund"] },
];

/** Installs dependencies (without lifecycle scripts) so knip can resolve imports. */
const installDependencies = async (repo, directory) => {
  if (fs.existsSync(path.join(directory, "node_modules"))) return;
  const manager = PACKAGE_MANAGERS.find(({ lockfile }) => fs.existsSync(path.join(directory, lockfile)));
  if (!manager) throw new Error(`${repo.id}: no lockfile found, cannot install dependencies for dead-code analysis.`);
  log(`[${repo.id}] installing dependencies with ${manager.command} (--dead-code)`);
  const command = manager.command === "npm" ? "npm" : "corepack";
  const args = manager.command === "npm" ? manager.args : [manager.command, ...manager.args];
  const code = await run(command, args, { cwd: directory, shell: process.platform === "win32" });
  if (code !== 0) throw new Error(`${repo.id}: ${manager.command} install failed with exit code ${code}.`);
};

/** Runs the built Vue Doctor CLI on a checkout and returns the report@2 document plus wall-clock time. */
const analyze = async (repo, directory, reportPath, { deadCode }) => {
  fs.rmSync(reportPath, { force: true });
  const args = [
    CLI_PATH,
    directory,
    "--format", "json",
    "--output", reportPath,
    "--no-timestamp",
    "--no-cache", // honest timings and no state shared between runs
    "--offline",
    "--quiet",
    "--yes",
    ...(deadCode ? [] : ["--no-dead-code"]),
  ];
  const startedAt = performance.now();
  const code = await run(process.execPath, args, { cwd: PACKAGE_DIRECTORY, timeout: SCAN_TIMEOUT_MS });
  const durationMs = Math.round(performance.now() - startedAt);
  // Exit code 1 only means a gate failed; 2 (usage/config) and 3 (analyzer failed) are real errors.
  if (code !== 0 && code !== 1) throw new Error(`${repo.id}: vue-doctor exited with code ${code}.`);
  return { report: JSON.parse(fs.readFileSync(reportPath, "utf-8")), durationMs };
};

/**
 * Runs the benchmark and returns the exit code (0 ok, 1 regression, 2 scan failure). The I/O layer can be replaced
 * through `deps` so the decision logic is testable without network: `fetchRepo(repo, directory)`,
 * `analyze(repo, scanDirectory, reportPath, { deadCode })`, `benchmarksDirectory`, `cacheDirectory`, `cliPath`,
 * `write(text)` for the markdown output.
 */
export const main = async (argv = process.argv.slice(2), deps = {}) => {
  const benchmarksDirectory = deps.benchmarksDirectory ?? BENCHMARKS_DIRECTORY;
  const defaultResultsPath = path.join(benchmarksDirectory, "results.json");
  const doFetch = deps.fetchRepo ?? fetchRepo;
  const doAnalyze = deps.analyze ?? analyze;
  const write = deps.write ?? ((text) => process.stdout.write(text));
  const { values } = parseArgs({
    args: argv,
    options: {
      repo: { type: "string", multiple: true },
      "repos-file": { type: "string" },
      shard: { type: "string" },
      cleanup: { type: "boolean", default: false },
      "dead-code": { type: "boolean", default: false },
      write: { type: "boolean", default: false },
      output: { type: "string" },
      compare: { type: "boolean", default: false },
      baseline: { type: "string" },
      "no-gate": { type: "boolean", default: false },
      "max-increase": { type: "string" },
      "max-increase-percent": { type: "string" },
      summary: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: false,
    strict: true,
  });
  if (values.help) {
    write(USAGE);
    return 0;
  }
  if (!deps.analyze && !fs.existsSync(CLI_PATH)) throw new Error(`${CLI_PATH} not found. Run \`npm run build\` first.`);

  const corpusMode = values["repos-file"] !== undefined;
  if (corpusMode && (values.compare || values.baseline || values.write)) {
    throw new Error("--repos-file cannot be combined with --compare, --baseline or --write; use --output.");
  }
  const reposPath = corpusMode ? path.resolve(values["repos-file"]) : path.join(benchmarksDirectory, "repos.json");
  const { repos } = JSON.parse(fs.readFileSync(reposPath, "utf-8"));
  validateRepos(repos);
  const filtered = values.repo ? repos.filter((repo) => values.repo.includes(repo.id)) : repos;
  const selected = values.shard ? selectShard(filtered, parseShard(values.shard)) : filtered;
  const unknown = (values.repo ?? []).filter((id) => !repos.some((repo) => repo.id === id));
  if (unknown.length > 0) throw new Error(`Unknown repo id(s): ${unknown.join(", ")}. Known: ${repos.map((repo) => repo.id).join(", ")}.`);

  // Read the baseline before anything can overwrite it (--write targets the same file).
  const baselinePath = values.compare || values.baseline ? (values.baseline ? path.resolve(values.baseline) : defaultResultsPath) : undefined;
  const baseline = baselinePath && fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, "utf-8")) : undefined;
  if (baselinePath && !baseline) log(`No baseline at ${baselinePath}; skipping comparison.`);

  const cacheDirectory = path.resolve(deps.cacheDirectory ?? (process.env.BENCHMARK_DIR || path.join(os.tmpdir(), "vue-doctor-benchmark")));
  fs.mkdirSync(cacheDirectory, { recursive: true });
  const version = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIRECTORY, "package.json"), "utf-8")).version;

  const results = {
    format: RESULTS_FORMAT,
    date: new Date().toISOString().slice(0, 10),
    vueDoctorVersion: version,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    deadCode: values["dead-code"],
    totalDurationMs: 0,
    repos: {},
  };
  const failures = [];
  for (const repo of selected) {
    try {
      const directory = path.join(cacheDirectory, `${repo.id}-${repo.sha.slice(0, 8)}`);
      await doFetch(repo, directory);
      const scanDirectory = resolveScanDirectory(directory, repo.directory, path);
      if (values["dead-code"]) await installDependencies(repo, directory);
      log(`[${repo.id}] analyzing${repo.directory ? ` (${repo.directory})` : ""}`);
      // The report is written next to (not inside) the checkout: Vue Doctor never writes into the scanned project.
      const { report, durationMs } = await doAnalyze(repo, scanDirectory, `${directory}.report.json`, { deadCode: values["dead-code"] });
      const allRules = countFindingsByRule(report);
      const { visible, withheld } = splitSecretRules(allRules);
      const rules = corpusMode ? visible : allRules;
      if (corpusMode) {
        addWithheld((results.withheldRules ??= {}), withheld);
        const cap = report.projects.map((project) => project.score.cap?.value).filter(Boolean).sort((left, right) => left - right)[0];
        if (cap) (results.scoreCaps ??= {})[cap] = (results.scoreCaps[cap] ?? 0) + 1;
      }
      results.repos[repo.id] = {
        url: repo.url,
        sha: repo.sha,
        ...(repo.directory ? { directory: repo.directory } : {}),
        durationMs,
        totalFindings: sumCounts(rules),
        ...(corpusMode ? countVisibleSeverities(report) : { errors: report.summary.errors, warnings: report.summary.warnings }),
        rules,
        ...(corpusMode ? { meta: summarizeReport(report) } : {}),
      };
      results.totalDurationMs += durationMs;
    } catch (error) {
      // Keep going: one crashing or hung repo must not hide the results of the others.
      const message = error instanceof Error ? error.message : String(error);
      log(`[${repo.id}] FAILED: ${message}`);
      failures.push({ id: repo.id, error: message });
    } finally {
      if (values.cleanup) {
        const directory = path.join(cacheDirectory, `${repo.id}-${repo.sha.slice(0, 8)}`);
        fs.rmSync(directory, { recursive: true, force: true });
        fs.rmSync(`${directory}.report.json`, { force: true });
      }
    }
  }
  if (failures.length > 0) results.failures = failures;

  const target = values.output ? path.resolve(values.output) : values.write ? defaultResultsPath : undefined;
  if (target) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${JSON.stringify(results, null, 2)}\n`, "utf-8");
    log(`Wrote ${target}`);
  }

  const sections = [
    `### Vue Doctor ${version} benchmark (${results.date}, dead-code ${results.deadCode ? "on" : "off"})`,
    renderSummaryTable(results),
    ...(corpusMode ? [] : ["#### Findings per rule", renderRuleTable(results)]),
  ];
  let regressions = [];
  if (baseline) {
    const tolerance = {
      absolute: values["max-increase"] === undefined ? DEFAULT_TOLERANCE.absolute : Number(values["max-increase"]),
      relative: values["max-increase-percent"] === undefined ? DEFAULT_TOLERANCE.relative : Number(values["max-increase-percent"]) / 100,
    };
    if (!Number.isFinite(tolerance.absolute) || !Number.isFinite(tolerance.relative) || tolerance.absolute < 0 || tolerance.relative < 0) {
      throw new Error("--max-increase and --max-increase-percent must be non-negative numbers.");
    }
    regressions = findRegressions(baseline, results, tolerance);
    sections.push(
      "#### Change vs. committed results",
      renderComparison(compareResults(baseline, results)),
      "#### Regression gate",
      renderRegressions(regressions, tolerance),
    );
  }
  if (failures.length > 0) {
    sections.push("#### Failed scans", failures.map((failure) => `- \`${failure.id}\`: ${failure.error}`).join("\n"));
  }
  const markdown = `${sections.join("\n\n")}\n`;
  write(markdown);
  if (values.summary && process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  // In corpus mode a crash or timeout is data (the aggregate reports it), not a reason to fail the shard.
  if (failures.length > 0 && !corpusMode) return 2;
  return regressions.length > 0 && !values["no-gate"] ? 1 : 0;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      log(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    },
  );
}
