// Corpus aggregation: merges the shard results of `benchmark.mjs --repos-file ... --output` into one dataset and a
// markdown report (rule prevalence, findings per KLOC-ish unit, concentration, score distribution, failures).
//
//   node scripts/corpus/aggregate.mjs <results-dir-or-file>... [--manifest benchmarks/corpus.json]
//                                     [--output corpus-summary.json] [--markdown corpus-summary.md]
//
// With --manifest the scan is checked against the committed corpus manifest: every manifest repository must have a result
// (or a recorded failure) at its pinned commit, and every scanned project must really have been detected as Vue. Repositories
// that were not detected as Vue are listed and left out of the statistics; the exit code is 1 on any mismatch.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isSecretRule } from "../benchmark/lib.mjs";

const percentile = (sorted, fraction) => (sorted.length === 0 ? undefined : sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]);

const collectFiles = (inputs) =>
  inputs.flatMap((input) => {
    const stat = fs.statSync(input);
    if (!stat.isDirectory()) return [input];
    return fs
      .readdirSync(input, { recursive: true, encoding: "utf-8" })
      .filter((name) => name.endsWith(".json"))
      .map((name) => path.join(input, name));
  });

/**
 * A scan counts as a Vue project when Vue Doctor found a project with source files and a Vue version or a known
 * framework. A plain Vue library has framework "unknown" but a detected Vue version, so it counts.
 */
export const isVueProject = (repo) =>
  Boolean(repo.meta) &&
  repo.meta.projects > 0 &&
  repo.meta.sourceFiles > 0 &&
  ((repo.meta.vueVersion !== undefined && repo.meta.vueVersion !== null) || (repo.meta.framework !== undefined && repo.meta.framework !== "unknown"));

/** More failed scans than this share of the manifest is a problem in itself (the manifest is wrong or the tool is broken). */
export const MAX_FAILURE_RATE = 0.05;

/** Compares the shard results with the manifest; every returned string is a problem. */
export const checkManifest = (manifest, repos, failures) => {
  const problems = [];
  const failed = new Set(failures.map((failure) => failure.id));
  for (const expected of manifest.repos) {
    const result = repos[expected.id];
    if (!result) {
      if (!failed.has(expected.id)) problems.push(`${expected.id}: in the manifest but neither scanned nor failed (shard missing?)`);
    } else if (result.sha !== expected.sha) {
      problems.push(`${expected.id}: scanned ${String(result.sha).slice(0, 8)} but the manifest pins ${expected.sha.slice(0, 8)}`);
    }
  }
  if (manifest.repos.length > 0 && failures.length / manifest.repos.length > MAX_FAILURE_RATE) {
    problems.push(`${failures.length} of ${manifest.repos.length} scans failed (more than ${MAX_FAILURE_RATE * 100}%)`);
  }
  const known = new Set(manifest.repos.map((repo) => repo.id));
  for (const id of Object.keys(repos)) if (!known.has(id)) problems.push(`${id}: scanned but not in the manifest`);
  return problems;
};

/** Pure aggregation over parsed shard documents. */
export const aggregate = (documents, manifest) => {
  const allRepos = {};
  const failures = [];
  const versions = new Set();
  const scoreCaps = {};
  const withheld = {};
  for (const document of documents) {
    if (document.format !== "vue-doctor/benchmark@1") continue;
    versions.add(document.vueDoctorVersion);
    Object.assign(allRepos, document.repos);
    failures.push(...(document.failures ?? []));
    for (const [cap, count] of Object.entries(document.scoreCaps ?? {})) scoreCaps[cap] = (scoreCaps[cap] ?? 0) + count;
    for (const [ruleId, total] of Object.entries(document.withheldRules ?? {})) {
      const sum = (withheld[ruleId] ??= { repos: 0, findings: 0 });
      sum.repos += total.repos;
      sum.findings += total.findings;
    }
  }
  // Projects that were not detected as Vue stay out of every statistic; they are reported on their own.
  const notVue = Object.keys(allRepos).filter((id) => !isVueProject(allRepos[id]));
  const repos = Object.fromEntries(Object.entries(allRepos).filter(([id]) => !notVue.includes(id)));
  const problems = manifest ? checkManifest(manifest, allRepos, failures) : [];
  const ids = Object.keys(repos);
  const scores = ids.map((id) => repos[id].meta?.score).filter((score) => typeof score === "number").sort((left, right) => left - right);
  const durations = ids.map((id) => repos[id].durationMs).sort((left, right) => left - right);

  const rules = {};
  for (const id of ids) {
    const repo = repos[id];
    for (const [ruleId, count] of Object.entries(repo.rules)) {
      const rule = (rules[ruleId] ??= { repos: 0, findings: 0, top: { repo: "", count: 0 }, perFile: [] });
      rule.repos += 1;
      rule.findings += count;
      if (count > rule.top.count) rule.top = { repo: id, count };
      if (repo.meta?.sourceFiles) rule.perFile.push(count / repo.meta.sourceFiles);
    }
  }
  const scanned = ids.length;
  const ruleRows = Object.entries(rules)
    .map(([ruleId, rule]) => {
      const perFile = rule.perFile.sort((left, right) => left - right);
      return {
        ruleId,
        repos: rule.repos,
        hitRate: scanned === 0 ? 0 : rule.repos / scanned,
        findings: rule.findings,
        medianPerFile: percentile(perFile, 0.5) ?? 0,
        // Share of all findings of the rule that come from one repo: high means one project, or one pattern, dominates.
        // Never named for secret rules: the summary is public.
        ...(isSecretRule(ruleId) ? {} : { topRepo: rule.top.repo, topShare: rule.findings === 0 ? 0 : rule.top.count / rule.findings }),
      };
    })
    .concat(
      Object.entries(withheld).map(([ruleId, total]) => ({ ruleId, ...total, hitRate: scanned === 0 ? 0 : total.repos / scanned })),
    )
    .sort((left, right) => right.findings - left.findings || left.ruleId.localeCompare(right.ruleId));

  const frameworks = {};
  for (const id of ids) {
    const framework = repos[id].meta?.framework ?? "unknown";
    frameworks[framework] = (frameworks[framework] ?? 0) + 1;
  }
  return {
    format: "vue-doctor/corpus@1",
    vueDoctorVersions: [...versions],
    scanned,
    failed: failures.length,
    notVue,
    manifestProblems: problems,
    expected: manifest?.repos.length,
    frameworks,
    score: { p10: percentile(scores, 0.1), p25: percentile(scores, 0.25), median: percentile(scores, 0.5), p75: percentile(scores, 0.75), p90: percentile(scores, 0.9) },
    // Score caps are counted, not attributed; `score` above is the score before caps.
    scoreCaps,
    durationMs: { median: percentile(durations, 0.5), p95: percentile(durations, 0.95), max: durations.at(-1) },
    rules: ruleRows,
    failures,
  };
};

export const renderMarkdown = (summary) => {
  const pct = (value) => `${(value * 100).toFixed(1)}%`;
  const lines = [
    `### Vue Doctor corpus scan (${summary.vueDoctorVersions.join(", ")})`,
    "",
    `Scanned **${summary.scanned}** Vue repositories${summary.expected === undefined ? "" : ` of **${summary.expected}** in the manifest`}, **${summary.failed}** failed (crash, timeout or fetch error), **${summary.notVue.length}** not detected as Vue and left out.`,
    `Frameworks: ${Object.entries(summary.frameworks).map(([name, count]) => `${name} ${count}`).join(", ") || "none"}.`,
    `Score caps triggered: ${Object.entries(summary.scoreCaps).map(([cap, count]) => `${cap} in ${count} repos`).join(", ") || "none"}.`,
    `Score before caps p10 / median / p90: ${summary.score.p10 ?? "-"} / ${summary.score.median ?? "-"} / ${summary.score.p90 ?? "-"}. Scan time median / p95 / max: ${((summary.durationMs.median ?? 0) / 1000).toFixed(1)}s / ${((summary.durationMs.p95 ?? 0) / 1000).toFixed(1)}s / ${((summary.durationMs.max ?? 0) / 1000).toFixed(1)}s.`,
    "",
    "#### Rules (most findings first)",
    "",
    "| Rule | Repos hit | Hit rate | Findings | Median / file | Top repo share |",
    "| --- | ---: | ---: | ---: | ---: | --- |",
    ...summary.rules.slice(0, 60).map(
      (rule) => `| \`${rule.ruleId}\` | ${rule.repos} | ${pct(rule.hitRate)} | ${rule.findings} | ${rule.medianPerFile?.toFixed(3) ?? "-"} | ${rule.topRepo ? `${pct(rule.topShare)} (${rule.topRepo})` : "withheld"} |`,
    ),
  ];
  const noisy = summary.rules.filter((rule) => rule.findings >= 50 && rule.topShare >= 0.5);
  if (noisy.length > 0) {
    lines.push("", "#### Dominated by one repo (triage first)", "", ...noisy.map((rule) => `- \`${rule.ruleId}\`: ${pct(rule.topShare)} of ${rule.findings} findings in \`${rule.topRepo}\``));
  }
  if (summary.notVue.length > 0) {
    lines.push("", "#### Not detected as Vue (excluded)", "", ...summary.notVue.slice(0, 50).map((id) => `- \`${id}\``));
  }
  if (summary.manifestProblems.length > 0) {
    lines.push("", "#### Manifest mismatches", "", ...summary.manifestProblems.slice(0, 50).map((problem) => `- ${problem}`));
  }
  if (summary.failures.length > 0) {
    lines.push("", "#### Failed scans", "", ...summary.failures.slice(0, 50).map((failure) => `- \`${failure.id}\`: ${String(failure.error).split("\n")[0]}`));
  }
  return `${lines.join("\n")}\n`;
};

export const main = (argv = process.argv.slice(2)) => {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { output: { type: "string", default: "corpus-summary.json" }, markdown: { type: "string" }, manifest: { type: "string" } },
    allowPositionals: true,
    strict: true,
  });
  if (positionals.length === 0) throw new Error("Pass at least one results file or directory.");
  const documents = collectFiles(positionals).map((file) => JSON.parse(fs.readFileSync(file, "utf-8")));
  const manifest = values.manifest ? JSON.parse(fs.readFileSync(path.resolve(values.manifest), "utf-8")) : undefined;
  const summary = aggregate(documents, manifest);
  fs.writeFileSync(path.resolve(values.output), `${JSON.stringify(summary, null, 2)}\n`, "utf-8");
  const markdown = renderMarkdown(summary);
  if (values.markdown) fs.writeFileSync(path.resolve(values.markdown), markdown, "utf-8");
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  process.stdout.write(markdown);
  return summary.manifestProblems.length > 0 || summary.notVue.length > 0 ? 1 : 0;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
