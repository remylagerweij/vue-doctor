import path from "node:path";
import type { ESLint, Linter } from "eslint";
import { CUSTOM_TEMPLATE_PLUGIN_NAME, CUSTOM_TEMPLATE_RULES } from "../plugin/custom-template-rules.js";
import {
  PLUGIN_NAME,
  createCustomTemplateRuleConfig,
  createTemplateRuleConfig,
  getRuleMeta,
  toDiagnosticRule,
  type TemplateRuleConfigEntry,
  type RuleOptionsById,
  type TemplateRuleOverrides,
} from "../plugin/registry.js";
import type { ProjectCapability } from "../plugin/define-rule.js";
import { SCRIPT_DEPENDENT_TEMPLATE_RULES, SCRIPT_SETUP_WARNING_RULES } from "../plugin/template-rules.js";
import type { Diagnostic, Framework } from "../types.js";
import { loadTypescriptParser } from "./load-typescript-parser.js";
import { detectProjectCapabilities } from "./project-capabilities.js";
import { stripTemplateRuleOptions } from "./project-linter-config.js";

// Directory-form patterns so ESLint prunes these trees instead of walking them.
export const ALWAYS_IGNORED_PATTERNS = [
  "**/.git/",
  "**/node_modules/",
  "**/dist/",
  "**/.nuxt/",
  "**/.output/",
  "**/coverage/",
];

export interface EslintBatchResult {
  diagnostics: Diagnostic[];
  totalResults: number;
  fatalResultsCount: number;
  firstFatalMessage?: string;
}

export interface EslintWorkerRequest {
  id: number;
  rootDirectory: string;
  files: string[];
  framework: Framework;
  templateRuleOverrides: TemplateRuleOverrides;
  /** Flat names of the off-by-default own rules the project turns on. */
  optedInRules?: string[];
  /** Configured options of own rules, by flat name. */
  ruleOptions?: RuleOptionsById;
}

export type EslintWorkerResponse =
  | { id: number; ok: true; result: EslintBatchResult }
  | { id: number; ok: false; error: string };

interface LoadedEslintRuntime {
  EslintClass: typeof import("eslint").ESLint;
  pluginVue: { configs: Record<string, unknown> };
  typescriptParser: ReturnType<typeof loadTypescriptParser>;
  templateExpressionParser: {
    parse: (code: string, options: Linter.ParserOptions) => unknown;
  };
}

let cachedRuntimePromise: Promise<LoadedEslintRuntime> | null = null;

const loadEslintRuntime = (): Promise<LoadedEslintRuntime> => {
  cachedRuntimePromise ??= Promise.all([
    import("eslint"),
    import("eslint-plugin-vue"),
    import("espree"),
  ]).then(([{ ESLint: EslintClass }, { default: pluginVue }, espree]) => {
    const typescriptParser = loadTypescriptParser();
    // Template expressions are nearly always plain JS, which espree parses far faster than TypeScript.
    const templateExpressionParser = {
      parse: (code: string, options: Linter.ParserOptions) => {
        try {
          return espree.parse(code, options as Parameters<typeof espree.parse>[1]);
        } catch {
          return typescriptParser.parse(code, options);
        }
      },
    };
    return { EslintClass, pluginVue, typescriptParser, templateExpressionParser };
  });
  return cachedRuntimePromise;
};

export const toProjectRelativePath = (rootDirectory: string, filePath: string): string =>
  path.relative(rootDirectory, filePath).split(path.sep).join("/");

const hasFatalMessage = (result: ESLint.LintResult): boolean =>
  result.messages.some((message) => message.fatal);

export const buildEslintOverrideConfig = (
  runtime: Pick<LoadedEslintRuntime, "pluginVue" | "typescriptParser" | "templateExpressionParser">,
  framework: Framework,
  activeTemplateRules: Record<string, TemplateRuleConfigEntry>,
  skipScriptParsing: boolean,
  optedInRules?: ReadonlySet<string>,
  capabilities?: ReadonlySet<ProjectCapability>,
  ruleOptions?: RuleOptionsById,
): Linter.Config[] => {
  const rulesForPass = skipScriptParsing
    ? Object.fromEntries(
        Object.entries(activeTemplateRules).filter(([ruleId]) => !SCRIPT_DEPENDENT_TEMPLATE_RULES.has(ruleId)),
      )
    : activeTemplateRules;
  const customTemplateRules = createCustomTemplateRuleConfig(framework, optedInRules, capabilities, ruleOptions);

  return [
    { ignores: ALWAYS_IGNORED_PATTERNS },
    ...(runtime.pluginVue.configs["flat/base"] as Linter.Config[]),
    {
      files: ["**/*.vue"],
      languageOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        parserOptions: {
          // `false` skips <script> so template rules survive a script that does not parse.
          parser: skipScriptParsing
            ? false
            : {
                "<template>": runtime.templateExpressionParser as never,
                ts: runtime.typescriptParser as never,
                tsx: runtime.typescriptParser as never,
                js: "espree",
                jsx: "espree",
              },
        },
      },
      linterOptions: { reportUnusedDisableDirectives: "off" },
      // Vue Doctor's own template rules (e.g. `v-html`), next to eslint-plugin-vue's.
      plugins: { [CUSTOM_TEMPLATE_PLUGIN_NAME]: { rules: CUSTOM_TEMPLATE_RULES as never } },
      rules: {
        ...(rulesForPass as Linter.RulesRecord),
        ...customTemplateRules,
        // eslint-plugin-vue applies <!-- eslint-disable --> template comments through this rule,
        // independently of allowInlineConfig. Off, so only vue-doctor-disable suppresses.
        "vue/comment-directive": "off",
      },
    },
  ];
};

const SCRIPT_BLOCK_TAG = /<script\b[^>]*>/gi;

/** Whether a 1-based line of an SFC lies in its `<script setup>` block. */
export const isInScriptSetup = (source: string, line: number): boolean => {
  let isSetup = false;
  for (const tag of source.matchAll(SCRIPT_BLOCK_TAG)) {
    if (source.slice(0, tag.index).split("\n").length > line) break;
    isSetup = /\ssetup(?=[\s>=])/i.test(tag[0]);
  }
  return isSetup;
};

/**
 * Lints a batch of `.vue` files in-process using the shared flat-config builder. Used by both
 * the main-thread fallback in `run-eslint-vue.ts` and the worker-thread entrypoint `eslint-worker.ts`.
 */
export const lintVueBatch = async (
  rootDirectory: string,
  files: string[],
  framework: Framework,
  resolvedOverrides: TemplateRuleOverrides,
  optedInRules?: ReadonlySet<string>,
  ruleOptions?: RuleOptionsById,
): Promise<EslintBatchResult> => {
  if (files.length === 0) {
    return { diagnostics: [], totalResults: 0, fatalResultsCount: 0 };
  }

  const runtime = await loadEslintRuntime();
  const capabilities = detectProjectCapabilities(rootDirectory);
  const hasCustomOptions = Object.values(resolvedOverrides).some(
    (entry) => entry !== "off" && entry.options.length > 0,
  );

  const createEslint = (
    skipScriptParsing: boolean,
    activeTemplateRules: Record<string, TemplateRuleConfigEntry>,
  ): ESLint =>
    new runtime.EslintClass({
      cwd: rootDirectory,
      // Never load the project's eslint.config.* — only the config below applies.
      overrideConfigFile: true,
      // eslint-disable comments must not hide Vue Doctor findings (use vue-doctor-disable).
      allowInlineConfig: false,
      overrideConfig: buildEslintOverrideConfig(runtime, framework, activeTemplateRules, skipScriptParsing, optedInRules, capabilities, ruleOptions),
      errorOnUnmatchedPattern: false,
      warnIgnored: false,
      cache: false,
      fix: false,
    });

  const lintWithRules = async (
    activeTemplateRules: Record<string, TemplateRuleConfigEntry>,
  ): Promise<ESLint.LintResult[]> => {
    const initialResults = await createEslint(false, activeTemplateRules).lintFiles(files);
    // A script syntax error would drop every template finding in the file: retry without the script.
    const unparsableFiles = initialResults.filter(hasFatalMessage).map((result) => result.filePath);
    if (unparsableFiles.length === 0) return initialResults;

    const retried = await createEslint(true, activeTemplateRules).lintFiles(unparsableFiles);
    const retriedByPath = new Map(retried.map((result) => [result.filePath, result]));
    return initialResults.map((result) => retriedByPath.get(result.filePath) ?? result);
  };

  let results: ESLint.LintResult[];
  try {
    results = await lintWithRules(createTemplateRuleConfig(resolvedOverrides, framework, capabilities));
  } catch (error) {
    if (hasCustomOptions) {
      // A malformed rule option in the project's ESLint config must not break the template pass.
      try {
        results = await lintWithRules(createTemplateRuleConfig(stripTemplateRuleOptions(resolvedOverrides), framework, capabilities));
      } catch (fallbackError) {
        const reason = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
        throw new Error(`eslint-plugin-vue failed: ${reason}`);
      }
    } else {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`eslint-plugin-vue failed: ${reason}`);
    }
  }

  const fatalResults = results.filter(hasFatalMessage);
  const firstFatalMessage = fatalResults[0]?.messages.find((message) => message.fatal)?.message;

  const diagnostics: Diagnostic[] = [];
  for (const result of results) {
    const relativePath = toProjectRelativePath(rootDirectory, result.filePath);

    for (const message of result.messages) {
      if (message.fatal || !message.ruleId) continue;
      // Own template rules (`vue-doctor/<rule>`) are reported like oxlint findings of the same rule.
      const ownRuleName = message.ruleId.startsWith(`${CUSTOM_TEMPLATE_PLUGIN_NAME}/`)
        ? message.ruleId.slice(CUSTOM_TEMPLATE_PLUGIN_NAME.length + 1)
        : undefined;
      const meta = ownRuleName
        ? getRuleMeta(PLUGIN_NAME, ownRuleName)
        : getRuleMeta("eslint-plugin-vue", message.ruleId);
      if (!meta) continue;

      diagnostics.push({
        filePath: relativePath,
        plugin: ownRuleName ? PLUGIN_NAME : "eslint-plugin-vue",
        rule: ownRuleName ? toDiagnosticRule(meta) : message.ruleId,
        severity:
          message.severity === 2 &&
          !(SCRIPT_SETUP_WARNING_RULES.has(message.ruleId) && isInScriptSetup(result.source ?? "", message.line))
            ? "error"
            : "warning",
        message: message.message,
        help: meta.help,
        line: message.line,
        column: message.column,
        category: meta.category,
      });
    }
  }

  return {
    diagnostics,
    totalResults: results.length,
    fatalResultsCount: fatalResults.length,
    firstFatalMessage,
  };
};
