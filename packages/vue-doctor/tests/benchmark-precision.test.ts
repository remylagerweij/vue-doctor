import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PRECISION_SLOS,
  PRECISION_FORMAT,
  evaluatePrecisionSlos,
  main,
  renderPrecisionReport,
  summarizePrecision,
  // @ts-expect-error plain .mjs script without type declarations
} from "../scripts/benchmark/precision.mjs";

const PRECISION_SEED_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../benchmarks/precision.json");

const sample = (
  ruleId: string,
  severity: "error" | "warning",
  verdict: "tp" | "fp" | "unlabeled" = "tp",
) => ({
  repo: "nuxt-com",
  ruleId,
  severity,
  file: "src/App.vue",
  line: 10,
  verdict,
});

const repeatSamples = (
  count: number,
  ruleId: string,
  severity: "error" | "warning",
  verdict: "tp" | "fp" | "unlabeled",
) => Array.from({ length: count }, () => sample(ruleId, severity, verdict));

describe("summarizePrecision", () => {
  it("aggregates totals, labeled counts, false-positive rates and per-rule stats", () => {
    const summary = summarizePrecision([
      ...repeatSamples(99, "vue-doctor/security/no-eval", "error", "tp"),
      sample("vue-doctor/security/no-eval", "error", "fp"),
      sample("vue-doctor/security/no-eval", "error", "unlabeled"),
      ...repeatSamples(19, "vue-doctor/correctness/no-direct-dom-manipulation", "warning", "tp"),
      sample("vue-doctor/correctness/no-direct-dom-manipulation", "warning", "fp"),
      ...repeatSamples(10, "vue-doctor/performance/no-deep-watch", "warning", "tp"),
    ]);

    expect(summary.total).toBe(131);
    expect(summary.labeled).toBe(130);
    expect(summary.unlabeled).toBe(1);
    expect(summary.bySeverity.error).toEqual({
      total: 101,
      labeled: 100,
      unlabeled: 1,
      tp: 99,
      fp: 1,
      fpRate: 0.01,
      precision: 0.99,
    });
    expect(summary.bySeverity.warning).toEqual({
      total: 30,
      labeled: 30,
      unlabeled: 0,
      tp: 29,
      fp: 1,
      fpRate: 1 / 30,
      precision: 29 / 30,
    });
    expect(Object.keys(summary.byRule)).toEqual([
      "vue-doctor/correctness/no-direct-dom-manipulation",
      "vue-doctor/performance/no-deep-watch",
      "vue-doctor/security/no-eval",
    ]);
    expect(summary.byRule["vue-doctor/correctness/no-direct-dom-manipulation"].fpRate).toBe(0.05);
  });

  it("handles an empty sample list cleanly", () => {
    const summary = summarizePrecision([]);
    expect(summary.total).toBe(0);
    expect(summary.labeled).toBe(0);
    expect(summary.fpRate).toBe(0);
    expect(summary.precision).toBe(1);
    expect(summary.byRule).toEqual({});
  });

  it("rejects malformed samples and inconsistent rule severities", () => {
    expect(() => summarizePrecision("not-an-array")).toThrow(/array/);
    expect(() => summarizePrecision([{ ruleId: "", severity: "error", verdict: "tp" }])).toThrow(/ruleId/);
    expect(() => summarizePrecision([{ ruleId: "r", severity: "info", verdict: "tp" }])).toThrow(/severity/);
    expect(() => summarizePrecision([{ ruleId: "r", severity: "error", verdict: "maybe" }])).toThrow(/verdict/);
    expect(() =>
      summarizePrecision([sample("r", "error", "tp"), sample("r", "warning", "tp")]),
    ).toThrow(/inconsistent/i);
  });
});

describe("evaluatePrecisionSlos", () => {
  it("enforces strictly < 1% FP rate for error rules and strictly < 5% FP rate for warning rules", () => {
    // Exactly at 1% (1/100) and 5% (1/20) fails strict inequality.
    const atBoundary = summarizePrecision([
      ...repeatSamples(99, "e", "error", "tp"),
      sample("e", "error", "fp"),
      ...repeatSamples(19, "w", "warning", "tp"),
      sample("w", "warning", "fp"),
    ]);
    const failed = evaluatePrecisionSlos(atBoundary);
    expect(failed.passed).toBe(false);
    expect(failed.checks.error.passed).toBe(false);
    expect(failed.checks.warning.passed).toBe(false);
    expect(failed.violations).toHaveLength(2);

    // Strictly below both thresholds passes: 1/101 (< 1%) and 1/21 (< 5%).
    const belowBoundary = summarizePrecision([
      ...repeatSamples(100, "e", "error", "tp"),
      sample("e", "error", "fp"),
      ...repeatSamples(20, "w", "warning", "tp"),
      sample("w", "warning", "fp"),
    ]);
    const passed = evaluatePrecisionSlos(belowBoundary);
    expect(passed.passed).toBe(true);
    expect(passed.violations).toEqual([]);
    expect(passed.ruleExceedances).toEqual([]);
  });

  it("passes vacuously when a severity tier only has unlabeled samples", () => {
    const summary = summarizePrecision([sample("e", "error", "unlabeled")]);
    const evaluation = evaluatePrecisionSlos(summary);
    expect(evaluation.passed).toBe(true);
    expect(renderPrecisionReport(summary, evaluation)).toContain("PASS (no labeled samples)");
  });

  it("commits a valid benchmarks/precision.json seed file that passes the SLO check", () => {
    const doc = JSON.parse(fs.readFileSync(PRECISION_SEED_PATH, "utf-8"));
    expect(doc.format).toBe(PRECISION_FORMAT);
    expect(doc.slos).toEqual(DEFAULT_PRECISION_SLOS);
    const summary = summarizePrecision(doc.samples);
    expect(evaluatePrecisionSlos(summary, doc.slos).passed).toBe(true);
  });
});

describe("precision CLI (--init and --check)", () => {
  const temporaryDirectories: string[] = [];

  afterEach(() => {
    for (const directory of temporaryDirectories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  const makeTempBenchmarks = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vdoc-precision-test-"));
    temporaryDirectories.push(root);
    const benchmarksDirectory = path.join(root, "benchmarks");
    fs.mkdirSync(benchmarksDirectory);
    let output = "";
    return {
      benchmarksDirectory,
      precisionPath: path.join(benchmarksDirectory, "precision.json"),
      deps: {
        benchmarksDirectory,
        cacheDirectory: path.join(root, "cache"),
        write: (text: string) => void (output += text),
      },
      output: () => output,
    };
  };

  it("initializes precision.json with --init, guards against accidental overwrite, and allows --force", async () => {
    const ctx = makeTempBenchmarks();
    expect(await main(["--init"], ctx.deps)).toBe(0);
    expect(ctx.output()).toContain("Initialized");
    const created = JSON.parse(fs.readFileSync(ctx.precisionPath, "utf-8"));
    expect(created.format).toBe(PRECISION_FORMAT);
    expect(created.slos).toEqual(DEFAULT_PRECISION_SLOS);
    expect(created.samples).toEqual([]);

    await expect(main(["--init"], ctx.deps)).rejects.toThrow(/already exists/);

    const seeded = [sample("vue-doctor/correctness/no-direct-dom-manipulation", "warning", "unlabeled")];
    expect(
      await main(["--init", "--force"], {
        ...ctx.deps,
        collectSamples: async () => seeded,
      }),
    ).toBe(0);
    const overwritten = JSON.parse(fs.readFileSync(ctx.precisionPath, "utf-8"));
    expect(overwritten.samples).toEqual(seeded);
  });

  it("exits 0 when --check passes and 1 when an SLO is breached", async () => {
    const ctx = makeTempBenchmarks();
    fs.writeFileSync(
      ctx.precisionPath,
      JSON.stringify({
        format: PRECISION_FORMAT,
        slos: DEFAULT_PRECISION_SLOS,
        samples: [
          ...repeatSamples(20, "vue-doctor/correctness/no-direct-dom-manipulation", "warning", "tp"),
          sample("vue-doctor/correctness/no-direct-dom-manipulation", "warning", "fp"),
        ],
      }),
    );
    expect(await main(["--check"], ctx.deps)).toBe(0);
    expect(ctx.output()).toContain("Precision SLO check passed");

    const customFile = path.join(ctx.benchmarksDirectory, "bad.json");
    fs.writeFileSync(
      customFile,
      JSON.stringify({
        format: PRECISION_FORMAT,
        slos: DEFAULT_PRECISION_SLOS,
        samples: [sample("vue-doctor/security/no-eval", "error", "fp")],
      }),
    );
    expect(await main(["--check", "--file", customFile], ctx.deps)).toBe(1);
    expect(ctx.output()).toContain("Precision SLO check failed");
  });
});
