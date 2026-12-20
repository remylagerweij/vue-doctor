import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs helpers without type declarations
import { parseShard, selectShard, summarizeReport } from "../scripts/benchmark/lib.mjs";
// @ts-expect-error plain .mjs script without type declarations
import { aggregate } from "../scripts/corpus/aggregate.mjs";
// @ts-expect-error plain .mjs script without type declarations
import { toCorpusEntries } from "../scripts/corpus/discover.mjs";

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
    expect(toCorpusEntries([item({})])).toEqual([{ id: "a__b", url: "https://github.com/a/b.git", license: "MIT", stars: 10 }]);
  });

  it("drops forks, archives, unknown licences and unsafe names", () => {
    const dropped = [item({ fork: true }), item({ archived: true }), item({ license: null }), item({ license: { spdx_id: "GPL-3.0" } }), item({ full_name: "../x" }), item({ full_name: "a/.." })];
    expect(toCorpusEntries(dropped)).toEqual([]);
  });
});

describe("corpus aggregation", () => {
  const repo = (score: number, rules: Record<string, number>) => ({ durationMs: 1000, rules, meta: { score, sourceFiles: 10, framework: "vite" } });
  const document = { format: "vue-doctor/benchmark@1", vueDoctorVersion: "9.9.9", repos: { a: repo(90, { r1: 8, r2: 1 }), b: repo(70, { r1: 2 }) }, failures: [{ id: "c", error: "boom" }] };

  it("computes prevalence, concentration and distribution across documents", () => {
    const summary = aggregate([document]);
    expect(summary.scanned).toBe(2);
    expect(summary.failed).toBe(1);
    const r1 = summary.rules.find((rule: { ruleId: string }) => rule.ruleId === "r1");
    expect(r1).toMatchObject({ repos: 2, hitRate: 1, findings: 10, topRepo: "a", topShare: 0.8 });
    expect(summary.score.median).toBe(90);
  });

  it("summarizes a report by its largest project", () => {
    const meta = summarizeReport({ projects: [{ sourceFiles: 3, framework: "vite", score: { value: 50 } }, { sourceFiles: 9, framework: "nuxt", vueVersion: "3", typescript: true, score: { value: 80 }, skipped: [{}] }] });
    expect(meta).toMatchObject({ projects: 2, sourceFiles: 12, framework: "nuxt", score: 80, skipped: 1 });
  });
});
