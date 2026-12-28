import pc from "picocolors";
import { EXIT_CODES } from "../core/gate.js";
import { logger, output } from "../utils/logger.js";
import { findRuleMeta, toRuleInfo, type RuleInfo } from "./rules.js";

export const explainRule = (query: string): RuleInfo | undefined => {
  const meta = findRuleMeta(query);
  return meta ? toRuleInfo(meta) : undefined;
};

export const formatRuleExplanation = (info: RuleInfo): string => {
  const sevColor = info.severity === "error" ? pc.red : pc.yellow;
  const lines: string[] = [
    "",
    pc.bold(`🩺 Rule: ${info.ruleId}`),
    "─".repeat(Math.min(process.stdout.columns || 80, 80)),
    `  ${pc.bold("Category:")}    ${info.category}`,
    `  ${pc.bold("Severity:")}    ${sevColor(info.severity)}`,
    `  ${pc.bold("Confidence:")}  ${info.confidence}`,
    `  ${pc.bold("Frameworks:")}  ${info.frameworks.join(", ")}`,
    `  ${pc.bold("Fixable:")}     ${info.fixable ? pc.green(info.unsafeFix ? "Yes (--fix --unsafe)" : "Yes (--fix)") : "No"}`,
    `  ${pc.bold("Since:")}       v${info.since}`,
    `  ${pc.bold("Engine:")}      ${info.engine}`,
  ];

  if (info.cwe && info.cwe.length > 0) {
    lines.push(`  ${pc.bold("CWE:")}         ${info.cwe.join(", ")}`);
  }
  if (info.owasp) {
    lines.push(`  ${pc.bold("OWASP:")}       ${info.owasp}`);
  }

  lines.push(
    `  ${pc.bold("Docs:")}        ${info.docsUrl}`,
    "",
    pc.bold("Why it matters & remediation:"),
    `  ${info.help}`,
    "",
    pc.bold("🤖 Agent Guidance:"),
    `  ${info.agentGuidance}`,
    "",
  );

  return lines.join("\n");
};

export const runExplainCommand = (ruleQuery: string, options: { json?: boolean } = {}): void => {
  const info = explainRule(ruleQuery);
  if (!info) {
    logger.error(`Rule not found: "${ruleQuery}". Run \`vue-doctor rules\` to list all rules.`);
    process.exitCode = EXIT_CODES.usageError;
    return;
  }

  if (options.json) {
    output.line(JSON.stringify(info, null, 2));
    return;
  }

  output.line(formatRuleExplanation(info));
};
