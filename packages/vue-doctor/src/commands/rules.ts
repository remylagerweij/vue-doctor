import type { Command } from "commander";
import pc from "picocolors";
import { CODEMODS } from "../fix/codemods.js";
import { RULE_REGISTRY, getCanonicalRuleId, categorySlug } from "../plugin/registry.js";
import type { RuleMeta } from "../plugin/define-rule.js";
import { resolveRuleKey } from "../plugin/rule-ids.js";
import { docsUrl } from "../utils/docs-url.js";

export interface RuleInfo {
  ruleId: string;
  name: string;
  category: string;
  severity: string;
  confidence: string;
  frameworks: string[];
  fixable: boolean;
  /** The fix changes edge-case behaviour, so it needs `--fix --unsafe`. */
  unsafeFix?: boolean;
  engine: string;
  since: string;
  help: string;
  agentGuidance: string;
  docsUrl: string;
  cwe?: string[];
  owasp?: string;
}

export const ruleDocsUrl = (meta: RuleMeta): string => {
  const cat = categorySlug(meta.category);
  const id = meta.id.replaceAll("/", "-");
  return docsUrl(`rules/${cat}/${id}`);
};

export const toRuleInfo = (meta: RuleMeta): RuleInfo => ({
  ruleId: getCanonicalRuleId(meta),
  name: meta.id,
  category: meta.category,
  severity: meta.defaultSeverity,
  confidence: meta.confidence,
  frameworks: meta.frameworks,
  fixable: meta.fixable,
  ...(CODEMODS.get(getCanonicalRuleId(meta))?.safety === "unsafe" ? { unsafeFix: true } : {}),
  engine: meta.engine,
  since: meta.since,
  help: meta.help,
  agentGuidance: meta.agentGuidance,
  docsUrl: ruleDocsUrl(meta),
  cwe: meta.cwe,
  owasp: meta.owasp,
});

export const findRuleMeta = (query: string): RuleMeta | undefined => {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return undefined;

  const direct = RULE_REGISTRY.find((meta) => {
    const canonical = getCanonicalRuleId(meta).toLowerCase();
    const id = meta.id.toLowerCase();
    const diag = `${categorySlug(meta.category)}/${id}`.toLowerCase();
    return canonical === normalized || id === normalized || diag === normalized;
  });
  if (direct) return direct;

  const resolution = resolveRuleKey(normalized);
  if (resolution.known && resolution.replacements.length > 0) {
    const replacementId = resolution.replacements[0].toLowerCase();
    return RULE_REGISTRY.find((meta) => getCanonicalRuleId(meta).toLowerCase() === replacementId);
  }
  return undefined;
};

export const registerRulesCommand = (program: Command): void => {
  program
    .command("rules")
    .description("List all Vue Doctor diagnostic rules and metadata")
    .option("--json", "Output rule catalog as JSON", false)
    .option("--category <category>", "Filter rules by category")
    .action((options: { json?: boolean; category?: string }) => {
      let rules = RULE_REGISTRY.map(toRuleInfo);

      if (options.category) {
        const cat = options.category.toLowerCase();
        rules = rules.filter((r) => r.category.toLowerCase() === cat);
      }

      if (options.json) {
        console.log(JSON.stringify(rules, null, 2));
        return;
      }

      console.log(pc.bold(`\nVue Doctor Rules (${rules.length} total)\n`));

      const byCategory = new Map<string, RuleInfo[]>();
      for (const rule of rules) {
        const list = byCategory.get(rule.category) ?? [];
        list.push(rule);
        byCategory.set(rule.category, list);
      }

      for (const [category, catRules] of byCategory) {
        console.log(pc.bold(pc.cyan(`\n● ${category} (${catRules.length})`)));
        for (const r of catRules) {
          const sevColor = r.severity === "error" ? pc.red : pc.yellow;
          const sev = sevColor(r.severity.padEnd(7));
          const fixTag = r.fixable ? pc.green(r.unsafeFix ? " [fixable with --unsafe]" : " [fixable]") : "";
          console.log(`  ${sev} ${pc.bold(r.ruleId)}${fixTag}`);
          console.log(`          ${pc.dim(r.help)}`);
        }
      }
      console.log("");
    });
};
