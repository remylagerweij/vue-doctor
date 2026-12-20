import { describe, expect, it } from "vitest";
import { explainRule, formatRuleExplanation } from "../src/commands/explain.js";
import { runCliInProcess } from "./support/run-cli-in-process.js";

describe("explainRule", () => {
  it("resolves canonical IDs, bare IDs, vue/* template rules, and 1.x aliases", () => {
    expect(explainRule("vue-doctor/security/no-eval")?.ruleId).toBe("vue-doctor/security/no-eval");
    expect(explainRule("no-eval")?.ruleId).toBe("vue-doctor/security/no-eval");
    expect(explainRule("security/no-eval")?.ruleId).toBe("vue-doctor/security/no-eval");
    expect(explainRule("vue/require-v-for-key")?.ruleId).toBe("vue/require-v-for-key");

    // 1.x aliases
    expect(explainRule("vue-doctor/no-eval")?.ruleId).toBe("vue-doctor/security/no-eval");
    expect(explainRule("no-v-html")?.ruleId).toBe("vue-doctor/security/no-unsafe-html-sink");
    expect(explainRule("vue/no-v-html")?.ruleId).toBe("vue-doctor/security/no-unsafe-html-sink");
    expect(explainRule("require-v-for-key")?.ruleId).toBe("vue/require-v-for-key");
  });

  it("formats all required rule details including frameworks, CWE/OWASP, guidance, and docs URL", () => {
    const info = explainRule("vue-doctor/security/no-eval")!;
    const output = formatRuleExplanation(info);

    expect(output).toContain("vue-doctor/security/no-eval");
    expect(output).toContain("Security");
    expect(output).toContain("error");
    expect(output).toContain("high");
    expect(output).toContain("vue, nuxt");
    expect(output).toContain("Fixable:");
    expect(output).toContain("CWE-95");
    expect(output).toContain("A03:2021");
    expect(output).toContain(info.help);
    expect(output).toContain(info.agentGuidance);
    expect(output).toContain(info.docsUrl);
  });
});

describe("CLI explain command", () => {
  it("prints formatted details for a rule on stdout", async () => {
    const run = await runCliInProcess(["explain", "no-eval"]);
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain("vue-doctor/security/no-eval");
    expect(run.stdout).toContain("Frameworks:");
    expect(run.stdout).toContain("CWE:");
    expect(run.stdout).toContain("OWASP:");
    expect(run.stdout).toContain("Agent Guidance:");
    expect(run.stdout).toContain("https://");
  });

  it("supports 1.x aliases and --json output", async () => {
    const run = await runCliInProcess(["explain", "vue-doctor/no-eval", "--json"]);
    expect(run.exitCode).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      ruleId: string;
      category: string;
      severity: string;
      confidence: string;
      frameworks: string[];
      fixable: boolean;
      cwe?: string[];
      owasp?: string;
      help: string;
      agentGuidance: string;
      docsUrl: string;
    };
    expect(parsed.ruleId).toBe("vue-doctor/security/no-eval");
    expect(parsed.category).toBe("Security");
    expect(parsed.severity).toBe("error");
    expect(parsed.confidence).toBe("high");
    expect(parsed.frameworks).toEqual(["vue", "nuxt"]);
    expect(parsed.fixable).toBe(false);
    expect(parsed.cwe).toContain("CWE-95");
    expect(parsed.owasp).toBe("A03:2021");
    expect(parsed.docsUrl).toContain("rules/security/no-eval");
  });

  it("supports vue/* template rules", async () => {
    const run = await runCliInProcess(["explain", "vue/require-v-for-key", "--json"]);
    expect(run.exitCode).toBe(0);
    const parsed = JSON.parse(run.stdout) as { ruleId: string; engine: string };
    expect(parsed.ruleId).toBe("vue/require-v-for-key");
    expect(parsed.engine).toBe("eslint-template");
  });

  it("exits with code 2 when the rule is unknown", async () => {
    const run = await runCliInProcess(["explain", "does-not-exist-xyz"]);
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("Rule not found");
  });
});
