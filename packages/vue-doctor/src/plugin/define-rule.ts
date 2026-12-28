import { getFilename } from "./helpers.js";
import { isTestFile } from "./test-files.js";
import type { Rule, RuleContext, RuleVisitors } from "./types.js";

/** Display categories, in the order findings are grouped in reports. */
export const RULE_CATEGORIES = [
  "Reactivity",
  "Architecture",
  "Performance",
  "Security",
  "Supply Chain",
  "Bundle Size",
  "Correctness",
  "Accessibility",
  "Ecosystem",
  "Nuxt",
  "Server",
  "Dead Code",
] as const;

export type RuleCategory = (typeof RULE_CATEGORIES)[number];

export type RuleSeverity = "error" | "warning" | "off";

export type RuleConfidence = "high" | "medium" | "low";

export type RuleFramework = "vue" | "nuxt" | "nitro";

/** Toolchain features a rule may depend on; detected per project by utils/project-capabilities.ts. */
export type ProjectCapability = "vue3" | "props-destructure" | "typescript" | "ssr" | "nuxt-image";

/**
 * Which analyzer runs the rule: oxlint (script AST), eslint-template (template AST), fs (project
 * files, see define-fs-rule.ts) or audit (opt-in network lookup, see define-audit-rule.ts).
 */
export type RuleEngine = "oxlint" | "eslint-template" | "fs" | "audit";

export interface RuleMeta {
  /** Rule name as it appears in findings, e.g. `no-moment` or (template rules) `vue/require-v-for-key`. */
  id: string;
  category: RuleCategory;
  /** Severity when the rule is enabled by default; `off` means registered but not enabled. */
  defaultSeverity: RuleSeverity;
  confidence: RuleConfidence;
  /**
   * Where the rule runs: `vue` rules run on every project, `nuxt` rules on Nuxt projects and `nitro`
   * rules on standalone Nitro servers. h3 server rules list `["nuxt", "nitro"]`.
   */
  frameworks: RuleFramework[];
  /** Project capabilities the rule needs; it is not run on projects that lack one. */
  requires?: ProjectCapability[];
  /** CWE identifiers, e.g. `["CWE-79"]`. */
  cwe?: string[];
  /** OWASP Top 10 category, e.g. `A03:2021`. */
  owasp?: string;
  fixable: boolean;
  /**
   * Marks findings of this rule as critical (an exposed secret): at `error` severity they cap the
   * score at 30 (see utils/calculate-score.ts). Only meaningful for Security rules.
   */
  critical?: boolean;
  /**
   * Marks a style preference (naming, casing, syntax choice) rather than a defect: its findings
   * weigh a quarter of a normal warning in the score (see utils/calculate-score.ts).
   */
  stylistic?: boolean;
  /** Vue Doctor version that introduced the rule. */
  since: string;
  /** Short, human-readable remediation shown next to a finding. */
  help: string;
  /** Instructions for an AI coding agent on how to fix a finding correctly. */
  agentGuidance: string;
  /**
   * JSON Schema of the rule's options object, set in config as `["warn", { ... }]`. Rules without it
   * take no options. Every property needs a `description`: the rule docs are generated from it.
   */
  options?: RuleOptionsSchema;
  engine: RuleEngine;
  /** Not run on test files and test-runner config (see test-files.ts): the code never ships. */
  skipTestFiles?: boolean;
}

export interface RuleOptionSchema {
  type: "boolean" | "string" | "array";
  description: string;
  items?: { type: "string" };
  enum?: readonly string[];
}

export interface RuleOptionsSchema {
  type: "object";
  properties: Record<string, RuleOptionSchema>;
  additionalProperties: false;
}

/** What a rule file passes to `defineRule`; the engine is implied. */
type OxlintRuleMeta = Omit<RuleMeta, "engine">;

/** ESLint-compatible rule metadata, which is all oxlint's JS plugin loader reads. */
interface HostRuleMeta {
  type: "problem" | "suggestion";
  docs: { description: string };
  schema: [] | [RuleOptionsSchema];
}

/** An oxlint/ESLint-compatible rule that also carries Vue Doctor's registry metadata. */
export interface DefinedRule extends Rule {
  meta: HostRuleMeta;
  /** Registry metadata. Kept apart from `meta` because hosts validate that object. */
  ruleMeta: RuleMeta;
}

interface RuleDefinition {
  meta: OxlintRuleMeta;
  create: (context: RuleContext) => RuleVisitors;
}

export const defineRule = ({ meta, create }: RuleDefinition): DefinedRule => ({
  meta: {
    type: meta.category === "Security" || meta.defaultSeverity === "error" ? "problem" : "suggestion",
    docs: { description: meta.help },
    schema: meta.options ? [meta.options] : [],
  },
  create: meta.skipTestFiles
    ? (context) => (isTestFile(getFilename(context)) ? {} : create(context))
    : create,
  ruleMeta: { ...meta, engine: "oxlint" },
});
