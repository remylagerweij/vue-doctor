// Labeled precision sampling harness for Vue Doctor benchmark findings.
//
//   node scripts/benchmark/precision.mjs --init [--force] [--sample] [--repo <id>]... [--per-rule <n>] [--file <path>]
//   node scripts/benchmark/precision.mjs --check [--file <path>]
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { resolveScanDirectory, validateRepos } from "./lib.mjs";

const PACKAGE_DIRECTORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const BENCHMARKS_DIRECTORY = path.resolve(PACKAGE_DIRECTORY, "..", "..", "benchmarks");
const CLI_PATH = path.join(PACKAGE_DIRECTORY, "dist", "cli.js");

export const PRECISION_FORMAT = "vue-doctor/precision@1";
export const DEFAULT_PRECISION_SLOS = Object.freeze({ error: 0.01, warning: 0.05 });

const VALID_SEVERITIES = new Set(["error", "warning"]);
const VALID_VERDICTS = new Set(["tp", "fp", "unlabeled"]);
const DEFAULT_SAMPLES_PER_RULE = 5;
const SCAN_TIMEOUT_MS = 20 * 60 * 1000;

const USAGE = `Usage: node scripts/benchmark/precision.mjs [options]

  --check            Verify labeled samples in benchmarks/precision.json meet SLOs (default)
  --init             Initialize benchmarks/precision.json (optionally sampling cached checkouts)
  --file <path>      Path to precision file (default: benchmarks/precision.json)
  --sample           With --init: sample findings from cached checkouts in $BENCHMARK_DIR
  --repo <id>        With --init --sample: only sample this repo from benchmarks/repos.json (repeatable)
  --per-rule <n>     With --init --sample: max findings to sample per rule (default: ${DEFAULT_SAMPLES_PER_RULE})
  --force            With --init: overwrite an existing precision file
  -h, --help         Show this help

SLOs:
  error rules        < ${(DEFAULT_PRECISION_SLOS.error * 100).toFixed(0)}% false-positive rate on labeled samples
  warning rules      < ${(DEFAULT_PRECISION_SLOS.warning * 100).toFixed(0)}% false-positive rate on labeled samples
`;

const createBucket = () => ({ total: 0, labeled: 0, unlabeled: 0, tp: 0, fp: 0, fpRate: 0, precision: 1 });

const finalizeBucket = (bucket) => {
  const labeled = bucket.tp + bucket.fp;
  return {
    ...bucket,
    labeled,
    fpRate: labeled > 0 ? bucket.fp / labeled : 0,
    precision: labeled > 0 ? bucket.tp / labeled : 1,
  };
};

const addVerdict = (bucket, verdict) => {
  bucket.total += 1;
  if (verdict === "tp") bucket.tp += 1;
  else if (verdict === "fp") bucket.fp += 1;
  else bucket.unlabeled += 1;
};

/**
 * Aggregates labeled precision samples by severity (`error`, `warning`) and by canonical `ruleId`.
 * Each sample must provide `ruleId`, `severity` (`"error" | "warning"`), and an optional `verdict`
 * (`"tp" | "fp" | "unlabeled"`, defaulting to `"unlabeled"`).
 */
export const summarizePrecision = (samples) => {
  if (!Array.isArray(samples)) {
    throw new Error("precision.json: `samples` must be an array.");
  }

  const overall = createBucket();
  const bySeverity = { error: createBucket(), warning: createBucket() };
  const byRuleMap = new Map();

  for (const [index, sample] of samples.entries()) {
    const label = `sample #${index + 1}`;
    if (!sample || typeof sample !== "object") {
      throw new Error(`${label}: expected an object.`);
    }
    if (typeof sample.ruleId !== "string" || sample.ruleId.trim() === "") {
      throw new Error(`${label}: invalid \`ruleId\`; expected a non-empty string.`);
    }
    if (!VALID_SEVERITIES.has(sample.severity)) {
      throw new Error(`${label} (${sample.ruleId}): invalid \`severity\` "${sample.severity}"; expected "error" or "warning".`);
    }
    const verdict = sample.verdict ?? "unlabeled";
    if (!VALID_VERDICTS.has(verdict)) {
      throw new Error(`${label} (${sample.ruleId}): invalid \`verdict\` "${verdict}"; expected "tp", "fp", or "unlabeled".`);
    }

    addVerdict(overall, verdict);
    addVerdict(bySeverity[sample.severity], verdict);

    let ruleBucket = byRuleMap.get(sample.ruleId);
    if (!ruleBucket) {
      ruleBucket = { ruleId: sample.ruleId, severity: sample.severity, ...createBucket() };
      byRuleMap.set(sample.ruleId, ruleBucket);
    } else if (ruleBucket.severity !== sample.severity) {
      throw new Error(`${label} (${sample.ruleId}): inconsistent \`severity\` "${sample.severity}" vs "${ruleBucket.severity}".`);
    }
    addVerdict(ruleBucket, verdict);
  }

  const sortedRules = [...byRuleMap.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([ruleId, bucket]) => [ruleId, finalizeBucket(bucket)]);

  return {
    ...finalizeBucket(overall),
    bySeverity: {
      error: finalizeBucket(bySeverity.error),
      warning: finalizeBucket(bySeverity.warning),
    },
    byRule: Object.fromEntries(sortedRules),
  };
};

const formatPercent = (rate) => `${(rate * 100).toFixed(2)}%`;

const validateSloValue = (name, value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 1) {
    throw new Error(`Invalid SLO for "${name}": expected a finite number in (0, 1], got ${value}.`);
  }
  return value;
};

/**
 * Evaluates a precision summary against false-positive rate SLOs (`< 1%` for `error` rules and
 * `< 5%` for `warning` rules by default). Tiers with zero labeled samples pass vacuously.
 */
export const evaluatePrecisionSlos = (summary, slos = DEFAULT_PRECISION_SLOS) => {
  const thresholds = {
    error: validateSloValue("error", slos?.error ?? DEFAULT_PRECISION_SLOS.error),
    warning: validateSloValue("warning", slos?.warning ?? DEFAULT_PRECISION_SLOS.warning),
  };

  const checks = {};
  const violations = [];
  for (const severity of ["error", "warning"]) {
    const stats = summary.bySeverity[severity];
    const maxFpRate = thresholds[severity];
    const passed = stats.labeled === 0 || stats.fpRate < maxFpRate;
    checks[severity] = {
      severity,
      labeled: stats.labeled,
      fp: stats.fp,
      fpRate: stats.fpRate,
      maxFpRate,
      passed,
    };
    if (!passed) {
      violations.push({
        severity,
        labeled: stats.labeled,
        fp: stats.fp,
        fpRate: stats.fpRate,
        maxFpRate,
        message: `${severity} rules FP rate ${formatPercent(stats.fpRate)} (${stats.fp}/${stats.labeled}) is not < ${formatPercent(maxFpRate)}`,
      });
    }
  }

  const ruleExceedances = Object.values(summary.byRule)
    .filter((rule) => rule.labeled > 0 && rule.fpRate >= thresholds[rule.severity])
    .sort((left, right) => right.fpRate - left.fpRate || left.ruleId.localeCompare(right.ruleId));

  return {
    passed: violations.length === 0,
    slos: thresholds,
    checks,
    violations,
    ruleExceedances,
  };
};

/** Renders a markdown report of the precision summary and SLO verdict. */
export const renderPrecisionReport = (summary, evaluation) => {
  const lines = [
    "### Vue Doctor labeled precision report",
    "",
    "| Severity | Total | Labeled | TP | FP | FP Rate | SLO | Status |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const severity of ["error", "warning"]) {
    const stats = summary.bySeverity[severity];
    const check = evaluation.checks[severity];
    const status = stats.labeled === 0 ? "PASS (no labeled samples)" : check.passed ? "PASS" : "FAIL";
    lines.push(
      `| ${severity} | ${stats.total} | ${stats.labeled} | ${stats.tp} | ${stats.fp} | ${formatPercent(stats.fpRate)} | < ${formatPercent(check.maxFpRate)} | ${status} |`,
    );
  }

  const rules = Object.values(summary.byRule);
  if (rules.length > 0) {
    lines.push(
      "",
      "#### By rule",
      "",
      "| Rule | Severity | Total | Labeled | TP | FP | FP Rate |",
      "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
    );
    for (const rule of rules) {
      lines.push(
        `| \`${rule.ruleId}\` | ${rule.severity} | ${rule.total} | ${rule.labeled} | ${rule.tp} | ${rule.fp} | ${formatPercent(rule.fpRate)} |`,
      );
    }
  }

  lines.push("");
  if (evaluation.passed) {
    lines.push(`Precision SLO check passed (${summary.labeled} labeled, ${summary.unlabeled} unlabeled).`);
  } else {
    lines.push(`Precision SLO check failed: ${evaluation.violations.map((v) => v.message).join("; ")}.`);
  }
  return `${lines.join("\n")}\n`;
};

const runCli = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: PACKAGE_DIRECTORY,
      stdio: ["ignore", "ignore", "inherit"],
      timeout: SCAN_TIMEOUT_MS,
    });
    child.on("error", reject);
    child.on("close", (code, signal) => (signal ? reject(new Error(`killed by ${signal}`)) : resolve(code ?? 1)));
  });

const scanCachedCheckout = async (repo, directory, reportPath) => {
  fs.rmSync(reportPath, { force: true });
  const args = [
    CLI_PATH,
    directory,
    "--format", "json",
    "--output", reportPath,
    "--no-timestamp",
    "--no-cache",
    "--offline",
    "--quiet",
    "--yes",
    "--no-dead-code",
  ];
  const code = await runCli(args);
  if (code !== 0 && code !== 1) {
    throw new Error(`${repo.id}: vue-doctor exited with code ${code}.`);
  }
  return JSON.parse(fs.readFileSync(reportPath, "utf-8"));
};

const collectSamplesFromCache = async ({ benchmarksDirectory, cacheDirectory, repoIds, perRule }) => {
  if (!fs.existsSync(CLI_PATH)) {
    throw new Error(`${CLI_PATH} not found. Run \`npm run build\` first.`);
  }
  const { repos } = JSON.parse(fs.readFileSync(path.join(benchmarksDirectory, "repos.json"), "utf-8"));
  validateRepos(repos);
  const selected = repoIds?.length ? repos.filter((repo) => repoIds.includes(repo.id)) : repos;
  const countsByRule = new Map();
  const samples = [];

  for (const repo of selected) {
    const checkoutDirectory = path.join(cacheDirectory, `${repo.id}-${repo.sha.slice(0, 8)}`);
    if (!fs.existsSync(path.join(checkoutDirectory, ".git"))) continue;
    const scanDirectory = resolveScanDirectory(checkoutDirectory, repo.directory, path);
    const reportPath = `${checkoutDirectory}.precision-report.json`;
    const report = await scanCachedCheckout(repo, scanDirectory, reportPath);
    for (const project of report.projects ?? []) {
      for (const finding of project.findings ?? []) {
        const currentCount = countsByRule.get(finding.ruleId) ?? 0;
        if (currentCount >= perRule) continue;
        countsByRule.set(finding.ruleId, currentCount + 1);
        samples.push({
          repo: repo.id,
          ruleId: finding.ruleId,
          severity: finding.severity,
          file: finding.file,
          line: finding.line,
          verdict: "unlabeled",
          notes: "",
        });
      }
    }
  }
  return samples;
};

/**
 * CLI entrypoint for `--init` and `--check`. Accepts `deps` overrides (`benchmarksDirectory`,
 * `cacheDirectory`, `write`, `collectSamples`) so tests can exercise decision logic without I/O.
 */
export const main = async (argv = process.argv.slice(2), deps = {}) => {
  const benchmarksDirectory = deps.benchmarksDirectory ?? BENCHMARKS_DIRECTORY;
  const write = deps.write ?? ((text) => process.stdout.write(text));

  const { values } = parseArgs({
    args: argv,
    options: {
      check: { type: "boolean", default: false },
      init: { type: "boolean", default: false },
      file: { type: "string" },
      sample: { type: "boolean", default: false },
      repo: { type: "string", multiple: true },
      "per-rule": { type: "string" },
      force: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: false,
    strict: true,
  });

  if (values.help) {
    write(USAGE);
    return 0;
  }
  if (values.init && values.check) {
    throw new Error("--init and --check cannot be used together.");
  }

  const precisionPath = path.resolve(values.file ?? path.join(benchmarksDirectory, "precision.json"));

  if (values.init) {
    if (fs.existsSync(precisionPath) && !values.force) {
      throw new Error(`Precision file already exists at ${precisionPath}. Pass --force to overwrite.`);
    }
    const perRule = values["per-rule"] === undefined ? DEFAULT_SAMPLES_PER_RULE : Number(values["per-rule"]);
    if (!Number.isInteger(perRule) || perRule < 1) {
      throw new Error(`--per-rule must be a positive integer, got "${values["per-rule"]}".`);
    }
    const cacheDirectory = path.resolve(deps.cacheDirectory ?? (process.env.BENCHMARK_DIR || path.join(os.tmpdir(), "vue-doctor-benchmark")));
    const samples = deps.collectSamples
      ? await deps.collectSamples({ benchmarksDirectory, cacheDirectory, repoIds: values.repo, perRule })
      : values.sample
        ? await collectSamplesFromCache({ benchmarksDirectory, cacheDirectory, repoIds: values.repo, perRule })
        : [];
    const doc = {
      format: PRECISION_FORMAT,
      generatedAt: new Date().toISOString().slice(0, 10),
      slos: { ...DEFAULT_PRECISION_SLOS },
      samples,
    };
    fs.mkdirSync(path.dirname(precisionPath), { recursive: true });
    fs.writeFileSync(precisionPath, `${JSON.stringify(doc, null, 2)}\n`, "utf-8");
    write(`Initialized ${precisionPath} (${samples.length} sample${samples.length === 1 ? "" : "s"}).\n`);
    return 0;
  }

  if (!fs.existsSync(precisionPath)) {
    throw new Error(`Precision file not found at ${precisionPath}. Run with --init first.`);
  }
  const doc = JSON.parse(fs.readFileSync(precisionPath, "utf-8"));
  if (doc?.format !== PRECISION_FORMAT) {
    throw new Error(`Unexpected precision file format "${doc?.format}"; expected "${PRECISION_FORMAT}".`);
  }
  const summary = summarizePrecision(doc.samples);
  const evaluation = evaluatePrecisionSlos(summary, doc.slos ?? DEFAULT_PRECISION_SLOS);
  write(renderPrecisionReport(summary, evaluation));
  return evaluation.passed ? 0 : 1;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 2;
    },
  );
}
