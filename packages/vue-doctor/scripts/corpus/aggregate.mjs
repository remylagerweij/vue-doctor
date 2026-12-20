// Corpus aggregation: merges the shard results of `benchmark.mjs --repos-file ... --output` into one dataset and a
// markdown report (rule prevalence, findings per KLOC-ish unit, concentration, score distribution, failures).
//
//   node scripts/corpus/aggregate.mjs <results-dir-or-file>... [--output corpus-summary.json] [--markdown corpus-summary.md]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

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

/** Pure aggregation over parsed shard documents. */
export const aggregate = (documents) => {
  const repos = {};
  const failures = [];
  const versions = new Set();
  for (const document of documents) {
    if (document.format !== "vue-doctor/benchmark@1") continue;
    versions.add(document.vueDoctorVersion);
    Object.assign(repos, document.repos);
    failures.push(...(document.failures ?? []));
  }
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
        topRepo: rule.top.repo,
        topShare: rule.findings === 0 ? 0 : rule.top.count / rule.findings,
      };
    })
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
    frameworks,
    score: { p10: percentile(scores, 0.1), p25: percentile(scores, 0.25), median: percentile(scores, 0.5), p75: percentile(scores, 0.75), p90: percentile(scores, 0.9) },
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
    `Scanned **${summary.scanned}** repositories, **${summary.failed}** failed (crash, timeout or fetch error).`,
    `Frameworks: ${Object.entries(summary.frameworks).map(([name, count]) => `${name} ${count}`).join(", ") || "none"}.`,
    `Score p10 / median / p90: ${summary.score.p10 ?? "-"} / ${summary.score.median ?? "-"} / ${summary.score.p90 ?? "-"}. Scan time median / p95 / max: ${((summary.durationMs.median ?? 0) / 1000).toFixed(1)}s / ${((summary.durationMs.p95 ?? 0) / 1000).toFixed(1)}s / ${((summary.durationMs.max ?? 0) / 1000).toFixed(1)}s.`,
    "",
    "#### Rules (most findings first)",
    "",
    "| Rule | Repos hit | Hit rate | Findings | Median / file | Top repo share |",
    "| --- | ---: | ---: | ---: | ---: | --- |",
    ...summary.rules.slice(0, 60).map(
      (rule) => `| \`${rule.ruleId}\` | ${rule.repos} | ${pct(rule.hitRate)} | ${rule.findings} | ${rule.medianPerFile.toFixed(3)} | ${pct(rule.topShare)} (${rule.topRepo}) |`,
    ),
  ];
  const noisy = summary.rules.filter((rule) => rule.findings >= 50 && rule.topShare >= 0.5);
  if (noisy.length > 0) {
    lines.push("", "#### Dominated by one repo (triage first)", "", ...noisy.map((rule) => `- \`${rule.ruleId}\`: ${pct(rule.topShare)} of ${rule.findings} findings in \`${rule.topRepo}\``));
  }
  if (summary.failures.length > 0) {
    lines.push("", "#### Failed scans", "", ...summary.failures.slice(0, 50).map((failure) => `- \`${failure.id}\`: ${String(failure.error).split("\n")[0]}`));
  }
  return `${lines.join("\n")}\n`;
};

export const main = (argv = process.argv.slice(2)) => {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { output: { type: "string", default: "corpus-summary.json" }, markdown: { type: "string" } },
    allowPositionals: true,
    strict: true,
  });
  if (positionals.length === 0) throw new Error("Pass at least one results file or directory.");
  const documents = collectFiles(positionals).map((file) => JSON.parse(fs.readFileSync(file, "utf-8")));
  const summary = aggregate(documents);
  fs.writeFileSync(path.resolve(values.output), `${JSON.stringify(summary, null, 2)}\n`, "utf-8");
  const markdown = renderMarkdown(summary);
  if (values.markdown) fs.writeFileSync(path.resolve(values.markdown), markdown, "utf-8");
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  process.stdout.write(markdown);
  return 0;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
