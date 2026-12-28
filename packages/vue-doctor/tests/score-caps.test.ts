import { describe, expect, it } from "vitest";
import type { Diagnostic } from "../src/types.js";
import { calculateScore } from "../src/utils/calculate-score.js";

const createDiagnostic = (overrides: Partial<Diagnostic> = {}): Diagnostic => ({
  filePath: "test.vue",
  plugin: "vue-doctor",
  rule: "test-rule",
  severity: "warning",
  message: "Test message",
  help: "Test help",
  line: 1,
  column: 1,
  category: "Test",
  ...overrides,
});

// Real rules, so the caps come from registry metadata: no-eval is a high-confidence Security
// rule, no-hardcoded-secret is flagged `critical`, vue/no-template-target-blank is a Security warning.
const evalError = createDiagnostic({ rule: "no-eval", severity: "error", category: "Security" });
const secretError = createDiagnostic({ rule: "no-hardcoded-secret", severity: "error", category: "Security" });
const secretWarning = createDiagnostic({ rule: "no-hardcoded-secret", severity: "warning", category: "Security" });

describe("calculateScore: versioning", () => {
  it("reports the formula version", () => {
    expect(calculateScore([]).version).toBe(3);
  });
});

describe("calculateScore: category sub-scores", () => {
  it("applies the unique-rule penalty model per category, worst first", () => {
    const { categories } = calculateScore([
      createDiagnostic({ rule: "a", category: "Performance" }),
      createDiagnostic({ rule: "a", category: "Performance", line: 9 }),
      createDiagnostic({ rule: "b", category: "Reactivity", severity: "error" }),
      createDiagnostic({ rule: "c", category: "Reactivity", severity: "warning" }),
    ]);
    expect(categories).toEqual([
      { category: "Reactivity", score: 94, label: "Great", errors: 1, warnings: 1 },
      { category: "Performance", score: 98, label: "Great", errors: 0, warnings: 2 },
    ]);
  });

  it("omits categories without findings and breaks ties by name", () => {
    const { categories } = calculateScore([
      createDiagnostic({ rule: "x", category: "Server" }),
      createDiagnostic({ rule: "y", category: "Nuxt" }),
    ]);
    expect(categories.map((entry) => entry.category)).toEqual(["Nuxt", "Server"]);
  });

  it("never caps a category score", () => {
    expect(calculateScore([evalError]).categories[0]).toMatchObject({ category: "Security", score: 96 });
  });
});

describe("calculateScore: security caps", () => {
  it("caps at 50 for a high-confidence security error", () => {
    const result = calculateScore([evalError]);
    expect(result.rawScore).toBe(96);
    expect(result.score).toBe(50);
    expect(result.label).toBe("Needs work");
    expect(result.cap).toEqual({ value: 50, reason: "security-error", ruleId: "vue-doctor/security/no-eval" });
  });

  it("caps at 30 for a critical secret", () => {
    const result = calculateScore([secretError]);
    expect(result.score).toBe(30);
    expect(result.label).toBe("Critical");
    expect(result.cap).toMatchObject({ value: 30, reason: "critical-secret" });
  });

  it("applies the stricter cap (30) when both are present", () => {
    const result = calculateScore([evalError, secretError]);
    expect(result.score).toBe(30);
    expect(result.cap?.reason).toBe("critical-secret");
  });

  it("does not cap security warnings only", () => {
    const result = calculateScore([
      createDiagnostic({ rule: "vue/no-template-target-blank", plugin: "eslint-plugin-vue", severity: "warning", category: "Security" }),
      secretWarning,
    ]);
    expect(result.cap).toBeNull();
    expect(result.score).toBe(result.rawScore);
  });

  it("does not cap errors of non-security rules", () => {
    const result = calculateScore([createDiagnostic({ rule: "x", severity: "error", category: "Correctness" })]);
    expect(result.cap).toBeNull();
    expect(result.score).toBe(96);
  });

  it("reports a cap only when it lowers the score", () => {
    const filler = Array.from({ length: 70 }, (_, index) => createDiagnostic({ rule: `warn-${index}` }));
    const result = calculateScore([evalError, ...filler]);
    expect(result.rawScore).toBeLessThan(50);
    expect(result.score).toBe(result.rawScore);
    expect(result.cap).toBeNull();
  });
});

describe("calculateScore: impact hints", () => {
  it("computes the exact gain of removing every finding of a rule, largest first", () => {
    const { score, impact } = calculateScore([
      createDiagnostic({ rule: "warn-a", category: "Performance" }),
      createDiagnostic({ rule: "warn-a", category: "Performance", line: 2 }),
      createDiagnostic({ rule: "err-b", severity: "error", category: "Correctness" }),
      createDiagnostic({ rule: "err-c", severity: "error", category: "Correctness" }),
    ]);
    // 100 - 4 - 4 - 2 = 90. Without err-b: 94 (+4); without warn-a: 92 (+2).
    expect(score).toBe(90);
    expect(impact).toEqual([
      { ruleId: "vue-doctor/err-b", gain: 4 },
      { ruleId: "vue-doctor/err-c", gain: 4 },
      { ruleId: "vue-doctor/warn-a", gain: 2 },
    ]);
  });

  it("accounts for the cap: removing the capping rule lifts the cap", () => {
    const result = calculateScore([evalError, createDiagnostic({ rule: "warn-a" })]);
    expect(result.score).toBe(50);
    // Without no-eval: 98 (+48). Removing the warning gains nothing under the cap, so it is omitted.
    expect(result.impact).toEqual([{ ruleId: "vue-doctor/security/no-eval", gain: 48 }]);
  });

  it("lifts only to the next cap when a second capping rule remains", () => {
    const result = calculateScore([evalError, secretError]);
    expect(result.score).toBe(30);
    // Removing the secret leaves the 50 cap (+20); removing no-eval changes nothing (still 30).
    expect(result.impact).toEqual([{ ruleId: "vue-doctor/security/no-hardcoded-secret", gain: 20 }]);
  });

  it("is empty for a clean project", () => {
    expect(calculateScore([]).impact).toEqual([]);
  });
});

describe("calculateScore: prevalence", () => {
  const findings = (count: number, overrides: Partial<Diagnostic> = {}) =>
    Array.from({ length: count }, (_, index) => createDiagnostic({ rule: "warn-a", line: index + 1, ...overrides }));
  const penalties = (count: number, sourceFiles: number, overrides: Partial<Diagnostic> = {}) =>
    // Ten rules, so the penalty of one is visible through the rounding: 100 - 10 * penalty.
    100 -
    calculateScore(
      Array.from({ length: 10 }, (_, rule) => findings(count, { rule: `rule-${rule}`, ...overrides })).flat(),
      { sourceFiles },
    ).score;

  it("costs more the more of the project a rule affects, up to one finding per twenty files", () => {
    expect(penalties(1, 1000)).toBe(2); // 2 * (0.1 + 0.9 * 0.02) = 0.236 per rule
    expect(penalties(25, 1000)).toBe(11); // 2 * (0.1 + 0.9 * 0.5) = 1.1
    expect(penalties(50, 1000)).toBe(20);
    expect(penalties(5000, 1000)).toBe(20);
  });

  it("counts half of an error's penalty however rare it is", () => {
    expect(penalties(1, 100_000, { severity: "error" })).toBe(20);
    expect(penalties(5000, 1000, { severity: "error" })).toBe(40);
  });

  it("does not treat one finding in a tiny project as widespread", () => {
    expect(penalties(1, 3)).toBe(penalties(1, 50));
    expect(penalties(1, 3)).toBeLessThan(20);
  });

  it("weighs style preferences a quarter", () => {
    const casing = { plugin: "eslint-plugin-vue", rule: "vue/component-name-in-template-casing" };
    const { score } = calculateScore([...findings(100, casing), ...findings(100, { rule: "correctness/prefer-defineProps-destructure" })]);
    expect(score).toBe(99); // 100 - 2 * 0.5
  });

  it("labels 90 and up Great, 75 and up Good", () => {
    const labelWith = (rules: number) => calculateScore(Array.from({ length: rules }, (_, index) => createDiagnostic({ rule: `r${index}` }))).label;
    expect([1, 5, 6, 12, 13, 25, 26].map(labelWith)).toEqual(["Great", "Great", "Good", "Good", "Needs work", "Needs work", "Critical"]);
  });
});
