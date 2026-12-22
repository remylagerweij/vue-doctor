import fs from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs helpers without type declarations
import { addWithheld, countVisibleSeverities, parseShard, selectShard, splitSecretRules, summarizeReport } from "../scripts/benchmark/lib.mjs";
// @ts-expect-error plain .mjs script without type declarations
import { aggregate, checkManifest, isVueProject, renderMarkdown } from "../scripts/corpus/aggregate.mjs";
// @ts-expect-error plain .mjs script without type declarations
import { chooseDirectory, countVueFiles, judge, pickPackageJsons, selectBest, toCandidates, vueDependenciesOf } from "../scripts/corpus/discover.mjs";

describe("corpus sharding", () => {
  it("parses i/n and rejects bad values", () => {
    expect(parseShard("2/5")).toEqual({ index: 2, count: 5 });
    for (const bad of ["0/5", "6/5", "a/b", "3", undefined]) expect(() => parseShard(bad)).toThrow(/Invalid --shard/);
  });

  it("selects disjoint round-robin slices that cover every item", () => {
    const items = Array.from({ length: 11 }, (_, index) => index);
    const slices = [1, 2, 3].map((index) => selectShard(items, { index, count: 3 }));
    expect(slices[0]).toEqual([0, 3, 6, 9]);
    expect(slices.flat().sort((left: number, right: number) => left - right)).toEqual(items);
  });
});

describe("corpus discovery", () => {
  const item = (overrides: Record<string, unknown>) => ({ full_name: "a/b", fork: false, archived: false, disabled: false, license: { spdx_id: "MIT" }, stargazers_count: 10, ...overrides });

  it("keeps permissively licensed, active repos and maps ids", () => {
    expect(toCandidates([item({})])).toEqual([{ id: "a__b", fullName: "a/b", url: "https://github.com/a/b.git", license: "MIT", stars: 10 }]);
  });

  it("drops forks, archives, unknown licences and unsafe names", () => {
    const dropped = [item({ fork: true }), item({ archived: true }), item({ license: null }), item({ license: { spdx_id: "GPL-3.0" } }), item({ full_name: "../x" }), item({ full_name: "a/.." })];
    expect(toCandidates(dropped)).toEqual([]);
  });
});

describe("corpus verification", () => {
  it("counts .vue files outside fixtures, build output and dependencies", () => {
    const paths = ["src/A.vue", "src/B.vue", "node_modules/x/C.vue", "dist/D.vue", "test/fixtures/E.vue", "packages/ui/__tests__/F.vue", "tests/format/vue/G.vue", "docs/examples/H.vue", "playground/I.vue", "README.md"];
    expect(countVueFiles(paths)).toBe(2);
  });

  it("picks the root package.json first, then the shallowest, never from node_modules", () => {
    const paths = ["packages/a/b/package.json", "node_modules/x/package.json", "package.json", "packages/a/package.json"];
    expect(pickPackageJsons(paths)).toEqual(["package.json", "packages/a/package.json", "packages/a/b/package.json"]);
    expect(pickPackageJsons(paths, 1)).toEqual(["package.json"]);
  });

  it("reads Vue-ish dependencies from every dependency field", () => {
    const manifest = { dependencies: { vue: "^3", lodash: "1" }, devDependencies: { vitepress: "1", "@vitejs/plugin-vue": "5", "@vue/cli-service": "5" }, peerDependencies: { quasar: "2" } };
    expect(vueDependenciesOf(manifest)).toEqual(["quasar", "vitepress", "vue"]);
    expect(vueDependenciesOf({ dependencies: { react: "18" } })).toEqual([]);
    expect(vueDependenciesOf(undefined)).toEqual([]);
  });

  it("rejects a repo without a Vue dependency or with too few .vue files, with the reason", () => {
    expect(judge({ vueFiles: 50, dependencies: ["vue"] }, { minVueFiles: 10 })).toEqual({ ok: true });
    expect(judge({ vueFiles: 50, dependencies: [] }, { minVueFiles: 10 })).toMatchObject({ ok: false, reason: expect.stringContaining("dependency") });
    expect(judge({ vueFiles: 3, dependencies: ["vue"] }, { minVueFiles: 10 })).toMatchObject({ ok: false, reason: expect.stringContaining("3 .vue files") });
  });

  it("scans the root when it holds the Vue code, otherwise the directory with the most .vue files", () => {
    const vue = (directory: string, count: number) => Array.from({ length: count }, (_, index) => `${directory}${directory ? "/" : ""}src/C${index}.vue`);
    expect(chooseDirectory(vue("", 12), [""])).toEqual({ directory: ".", vueFiles: 12 });
    expect(chooseDirectory([...vue("web", 30), ...vue("admin", 5)], ["web", "admin"])).toEqual({ directory: "web", vueFiles: 30 });
    // a root that declares Vue is scanned as a whole (it covers the packages below it)
    expect(chooseDirectory([...vue("ui", 40), ...vue("", 2)], ["", "ui"])).toEqual({ directory: ".", vueFiles: 42 });
    expect(chooseDirectory([...vue("apps/b", 10), ...vue("apps/a", 10)], ["apps/b", "apps/a"])).toEqual({ directory: "apps/a", vueFiles: 10 });
    expect(chooseDirectory([], [])).toEqual({ directory: ".", vueFiles: 0 });
  });

  it("selects the best by stars and caps repositories per owner", () => {
    const repo = (fullName: string, stars: number) => ({ id: fullName.replace("/", "__"), fullName, stars });
    const verified = [repo("a/one", 10), repo("a/two", 90), repo("a/three", 80), repo("b/one", 50), repo("c/one", 5)];
    const picked = selectBest(verified, { limit: 4, maxPerOwner: 2 }).map((entry: { fullName: string }) => entry.fullName);
    expect(picked).toEqual(["a/two", "a/three", "b/one", "c/one"]);
  });

  it("keeps only the most starred of two repositories at the same commit", () => {
    const verified = [{ id: "a__mirror", fullName: "a/mirror", stars: 5, sha: "1" }, { id: "a__main", fullName: "a/main", stars: 9, sha: "1" }];
    expect(selectBest(verified, { limit: 5, maxPerOwner: 5 }).map((entry: { id: string }) => entry.id)).toEqual(["a__main"]);
  });

  it("has a manifest of 1000 distinct repositories and commits", () => {
    const { repos } = JSON.parse(fs.readFileSync(new URL("../../../benchmarks/corpus.json", import.meta.url), "utf8"));
    expect(new Set(repos.map((repo: { id: string }) => repo.id)).size).toBe(1000);
    expect(new Set(repos.map((repo: { sha: string }) => repo.sha)).size).toBe(1000);
  });
});

describe("corpus manifest check", () => {
  const vue = { meta: { projects: 1, sourceFiles: 4, framework: "vite" } };

  it("detects Vue projects by framework and source files", () => {
    expect(isVueProject(vue)).toBe(true);
    expect(isVueProject({ meta: { projects: 1, sourceFiles: 4, framework: "unknown", vueVersion: "^3.5.0" } })).toBe(true);
    expect(isVueProject({ meta: { projects: 1, sourceFiles: 4, framework: "unknown", vueVersion: null } })).toBe(false);
    expect(isVueProject({ meta: { projects: 0, sourceFiles: 0 } })).toBe(false);
    expect(isVueProject({})).toBe(false);
  });

  it("flags missing shards, moved commits and unlisted repositories", () => {
    const manifest = { repos: [{ id: "a", sha: "a".repeat(40) }, { id: "b", sha: "b".repeat(40) }, { id: "c", sha: "c".repeat(40) }] };
    const repos = { a: { sha: "f".repeat(40) }, x: { sha: "x" } };
    const problems = checkManifest(manifest, repos, [{ id: "c", error: "timeout" }]);
    expect(problems).toHaveLength(4);
    expect(problems.join("\n")).toMatch(/1 of 3 scans failed/);
    expect(problems.join("\n")).toMatch(/a: scanned ffffffff but the manifest pins aaaaaaaa/);
    expect(problems.join("\n")).toMatch(/b: in the manifest but neither scanned nor failed/);
    expect(problems.join("\n")).toMatch(/x: scanned but not in the manifest/);
  });

  it("excludes projects not detected as Vue from the statistics and reports them", () => {
    const document = { format: "vue-doctor/benchmark@1", vueDoctorVersion: "1", repos: { good: { sha: "s", durationMs: 1, rules: { r: 1 }, ...vue }, docs: { sha: "s", durationMs: 1, rules: { r: 9 }, meta: { projects: 1, sourceFiles: 2, framework: "unknown" } } } };
    const summary = aggregate([document], { repos: [{ id: "good", sha: "s" }, { id: "docs", sha: "s" }] });
    expect(summary.scanned).toBe(1);
    expect(summary.notVue).toEqual(["docs"]);
    expect(summary.rules.find((rule: { ruleId: string }) => rule.ruleId === "r")).toMatchObject({ findings: 1, repos: 1 });
    expect(summary.manifestProblems).toEqual([]);
  });
});

describe("corpus aggregation", () => {
  const repo = (score: number, rules: Record<string, number>) => ({ sha: "s", durationMs: 1000, rules, meta: { score, projects: 1, sourceFiles: 10, framework: "vite" } });
  const document = { format: "vue-doctor/benchmark@1", vueDoctorVersion: "9.9.9", repos: { a: repo(90, { r1: 8, r2: 1 }), b: repo(70, { r1: 2 }) }, failures: [{ id: "c", error: "boom" }] };

  it("computes prevalence, concentration and distribution across documents", () => {
    const summary = aggregate([document]);
    expect(summary.scanned).toBe(2);
    expect(summary.failed).toBe(1);
    const r1 = summary.rules.find((rule: { ruleId: string }) => rule.ruleId === "r1");
    expect(r1).toMatchObject({ repos: 2, hitRate: 1, findings: 10, topRepo: "a", topShare: 0.8 });
    expect(summary.score.median).toBe(90);
  });

  it("publishes secret rules as totals only, never per repository", () => {
    const secret = "vue-doctor/security/no-hardcoded-secret";
    expect(splitSecretRules({ [secret]: 2, "vue-doctor/nuxt/no-secret-in-public-runtime-config": 1, "vue-doctor/security/no-eval": 3 })).toEqual({
      visible: { "vue-doctor/security/no-eval": 3 },
      withheld: { [secret]: 2, "vue-doctor/nuxt/no-secret-in-public-runtime-config": 1 },
    });
    const totals = addWithheld(addWithheld({}, { [secret]: 2 }), { [secret]: 1 });
    expect(totals).toEqual({ [secret]: { repos: 2, findings: 3 } });
    const report = { projects: [{ findings: [{ ruleId: secret, severity: "error" }, { ruleId: "vue/x", severity: "error" }, { ruleId: "vue/y", severity: "warning" }] }] };
    expect(countVisibleSeverities(report)).toEqual({ errors: 1, warnings: 1 });

    const summary = aggregate([{ ...document, withheldRules: totals, scoreCaps: { 30: 2 } }, { ...document, repos: {}, failures: [], scoreCaps: { 30: 1 } }]);
    const row = summary.rules.find((rule: { ruleId: string }) => rule.ruleId === secret);
    expect(row).toEqual({ ruleId: secret, repos: 2, findings: 3, hitRate: 1 });
    expect(summary.scoreCaps).toEqual({ 30: 3 });
    expect(renderMarkdown(summary)).toContain("withheld");
    // Even a shard written without withholding does not get its secret rows attributed.
    const old = aggregate([{ ...document, repos: { a: repo(30, { [secret]: 1 }) } }]);
    expect(old.rules[0]).not.toHaveProperty("topRepo");
  });

  it("reports the score before caps", () => {
    const meta = summarizeReport({ projects: [{ sourceFiles: 3, framework: "vite", score: { value: 30, rawScore: 88 } }] });
    expect(meta.score).toBe(88);
  });

  it("summarizes a report by its largest project", () => {
    const meta = summarizeReport({ projects: [{ sourceFiles: 3, framework: "vite", score: { value: 50 } }, { sourceFiles: 9, framework: "nuxt", vueVersion: "3", typescript: true, score: { value: 80 }, skipped: [{}] }] });
    expect(meta).toMatchObject({ projects: 2, sourceFiles: 12, framework: "nuxt", score: 80, skipped: 1 });
  });
});
