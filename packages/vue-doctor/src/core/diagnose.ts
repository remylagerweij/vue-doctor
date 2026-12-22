import path from "node:path";
import { performance } from "node:perf_hooks";
import { loadConfig, validateConfig } from "../config/load-config.js";
import { applyBaseline, readBaseline, type BaselineSummary } from "./baseline.js";
import { openAnalysisCache, resolveCacheDirectory, type CacheStats } from "./cache.js";
import { computeCacheContexts, computeDeadCodeKey } from "./cache-keys.js";
import { getEnabledFsRules } from "../plugin/registry.js";
import { listProjectFiles } from "../utils/list-project-files.js";
import { computeProjectListingKey, runProjectChecks, snapshotProjectInput } from "../utils/run-project-checks.js";
import { addFingerprints } from "./fingerprint.js";
import { keepChangedLineFindings } from "./diff-lines.js";
import type { ChangedLines } from "../utils/changed-lines.js";
import { createRuleIdReporter } from "../plugin/rule-ids.js";
import type { CategoryScore, Diagnostic, ProjectInfo, ScoreCap, ScoreImpact, VueDoctorConfig } from "../types.js";
import { logger } from "../utils/logger.js";
import { calculateScore } from "../utils/calculate-score.js";
import { OXLINT_NODE_REQUIREMENT } from "../constants.js";
import { combineDiagnostics, computeVueIncludePaths } from "../utils/combine-diagnostics.js";
import { discoverProject, isSupportedProject, listNestedWorkspaceDirectories } from "../utils/discover-project.js";
import { resolveNodeForOxlint } from "../utils/resolve-compatible-node.js";
import { runEslintVue } from "../utils/run-eslint-vue.js";
import { runAudit } from "../utils/run-audit.js";
import type { FetchImplementation } from "../utils/osv.js";
import { runKnip, type KnipSession } from "../utils/run-knip.js";
import { isUnpreparedNuxtProject } from "../utils/nuxt-project.js";
import { compileGlobPattern } from "../utils/match-glob-pattern.js";
import { isInsideAnyDirectory, listProjectSourceFiles, normalizeRelativePath } from "../utils/list-source-files.js";
import { runOxlint } from "../utils/run-oxlint.js";
import { applySuppressions, type SuppressedSummary } from "../utils/suppressions.js";
import { readProjectLinterConfig, resolveEffectiveLinterConfig } from "../utils/project-linter-config.js";
import { findNitroServerDirectory, inferServerRuleOptions } from "../utils/server-project-facts.js";
import { mergeRuleOptions, resolveConfiguredRuleOptions, resolveRunnableRules } from "../config/rule-options.js";

export type AnalyzerName = "lint" | "template" | "dead-code" | "project" | "audit";

export type ProgressEvent =
  | { type: "start"; analyzer: AnalyzerName }
  | { type: "done"; analyzer: AnalyzerName; durationMs: number; count: number }
  | { type: "fail"; analyzer: AnalyzerName; durationMs: number; reason: string };

export interface DiagnoseOptions {
  /** Run oxlint with the Vue Doctor plugin. Default: true. */
  lint?: boolean;
  /** Run eslint-plugin-vue template checks. Default: follows `lint`. */
  templateLint?: boolean;
  /**
   * Run the project checks: filesystem rules such as committed `.env` files (see
   * `defineFsRule`). They only read the project; with `includePaths` set, only findings in
   * those files are kept. Default: true.
   */
  projectChecks?: boolean;
  /** Run knip dead-code analysis. Default: true (skipped when `includePaths` is set). */
  deadCode?: boolean;
  /**
   * Run the dependency vulnerability audit: the lockfile's package versions are sent to OSV.dev
   * (see docs/guide/dependency-audit.md). Opt-in, because it is the one feature that uses the
   * network; skipped, with a reason, when `offline` is set. Default: the config's `audit.enabled`, else false.
   */
  audit?: boolean;
  /** HTTP implementation for the audit (default: global `fetch`); lets tests and hosts supply recorded or proxied responses. */
  auditFetch?: FetchImplementation;
  /** Only analyse these files (relative to the project directory). */
  includePaths?: string[];
  /**
   * Only report findings on these lines (`--diff-lines`, see `getChangedLines`): findings on other
   * lines are dropped before the baseline, the score and the gate see them. File-level findings
   * (filesystem rules, audit, anything without a line) are kept when their file is a key. Default: report all.
   */
  changedLines?: ChangedLines;
  /** Scan even when the project uses neither Vue, Nuxt nor standalone Nitro. */
  force?: boolean;
  /**
   * Guarantee zero network access. Vue Doctor never uses the network by default; features that
   * need it (e.g. the OSV dependency audit) are skipped when this is set. Default: false, or true
   * when the `VUE_DOCTOR_OFFLINE=1` environment variable is set.
   */
  offline?: boolean;
  /**
   * Honour `vue-doctor-disable*` comments. Set to false for an audit: every finding is reported
   * (and counts toward score and gate) even where a comment hides it; `unsuppressed` on the result
   * says how many comments would have hidden. Config `ignore` and baselines still apply. The
   * cache is unaffected (it holds findings before suppression). Default: true.
   */
  inlineDisables?: boolean;
  /**
   * Reuse findings for unchanged files from the content-hash cache (see core/cache.ts).
   * Default: the config's `cache`, else true.
   */
  cache?: boolean;
  /**
   * Use this config instead of loading one from the project directory (`null`: no config).
   * Loading throws `ConfigError` when the project config is invalid.
   */
  config?: VueDoctorConfig | null;
  /**
   * Baseline file (absolute, or relative to the project directory) whose findings get
   * `status: "baseline"`; all others get `status: "new"`. Defaults to the config's `baseline`;
   * `null` disables it. Throws `BaselineError` when the file is missing or invalid.
   */
  baseline?: string | null;
  /**
   * Share one knip run between several projects of the same monorepo (see `createKnipSession`):
   * knip analyses the whole monorepo once and each project takes its own findings from the result.
   * Use one session per scan run, never across runs. Default: each call runs knip for itself, with
   * the same findings.
   */
  knipSession?: KnipSession;
  /** Progress notifications, e.g. to drive spinners. Never called for output. */
  onProgress?: (event: ProgressEvent) => void;
  /** Diagnostic detail for `--debug` (`namespace` like "config" or "lint"); never needed for results. */
  onDebug?: (namespace: string, message: string) => void;
}

export interface SkippedAnalyzer {
  analyzer: AnalyzerName;
  reason: string;
}

export interface DiagnoseResult {
  project: ProjectInfo;
  diagnostics: Diagnostic[];
  /** Findings hidden by `vue-doctor-disable*` comments (never by eslint-disable/oxlint-disable). */
  suppressed: SuppressedSummary;
  /** Present only when `inlineDisables: false`: the findings that comments would have hidden (they are reported). */
  unsuppressed?: SuppressedSummary;
  /** `eslint-disable` / `oxlint-disable` comments seen in files with findings; they have no effect. */
  foreignDirectives: number;
  /** Overall score (0-100) after caps; the `--min-score` gate compares against this value. */
  score: number;
  label: string;
  /** Version of the score formula (see docs/guide/scoring.md). */
  scoreVersion: number;
  /** Score before caps. */
  rawScore: number;
  /** The security cap that lowered the score; `null` when none applied. */
  scoreCap: ScoreCap | null;
  /** Sub-scores of the categories that have findings, worst first. */
  categoryScores: CategoryScore[];
  /** Overall score gain per rule if all its findings were fixed, largest first. */
  impact: ScoreImpact[];
  skipped: SkippedAnalyzer[];
  /** Milliseconds per analyzer plus `total`. */
  timings: Record<string, number>;
  isDiffMode: boolean;
  includePaths: string[];
  /** Cache hits and misses per analyzer; absent when the cache is disabled. */
  cache?: CacheStats;
  /** Whether the run was restricted to zero network access. */
  offline: boolean;
  /** Present when a baseline was applied. */
  baseline?: BaselineSummary;
  /** With `changedLines`: findings left out because they are not on a changed line. */
  outsideChangedLines?: number;
}

export class NoVueDependencyError extends Error {
  constructor(directory: string) {
    super(`No Vue, Nuxt or Nitro dependency found in ${directory}/package.json. Use --force to bypass this check.`);
    this.name = "NoVueDependencyError";
  }
}

const loadBaselineReference = (directory: string, baselineOption: string) => {
  const baselinePath = path.resolve(directory, baselineOption);
  return { baselinePath, fingerprints: readBaseline(baselinePath) };
};

// Without `.nuxt/`, knip cannot resolve Nuxt's auto-imports and aliases, so these report used code as unused.
const NUXT_TYPES_DEPENDENT_KNIP_RULES = new Set(["files", "exports", "types"]);

const UNPREPARED_NUXT_REASON =
  "unused files, exports and types were not checked: this Nuxt project has no .nuxt/ directory, so knip cannot see its auto-imports and aliases. Run `nuxi prepare` first";

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Runs every analyzer for one project and returns the combined, filtered and scored result.
 * Pure apart from rule-ID warnings (deprecated/unknown IDs in config or suppression comments go to
 * stderr via the logger): it never writes to stdout, never exits the process and never mutates the project.
 */
export const diagnose = async (
  directoryInput: string,
  options: DiagnoseOptions = {},
): Promise<DiagnoseResult> => {
  const startTime = performance.now();
  // Analyzers (ESLint cwd, oxlint tsconfig lookup in temp mirrors) require an absolute root.
  const directory = path.resolve(directoryInput);
  const project = discoverProject(directory);

  if (!isSupportedProject(project) && !options.force) {
    throw new NoVueDependencyError(directory);
  }

  const config =
    options.config === undefined
      ? ((await loadConfig(directory))?.config ?? null)
      : options.config && (await validateConfig(options.config, "options.config"));

  // 1.x rule IDs keep working; each distinct one is reported once per run (also by suppression comments).
  const ruleIdReporter = createRuleIdReporter(logger.warn);
  for (const key of Object.keys(config?.rules ?? {})) ruleIdReporter.check(key, 'config "rules"');
  for (const key of config?.ignore?.rules ?? []) ruleIdReporter.check(key, 'config "ignore.rules"');
  for (const override of config?.overrides ?? []) {
    for (const key of Object.keys(override.rules)) ruleIdReporter.check(key, 'config "overrides"');
  }

  // Read the baseline up front so a missing file fails fast, before any analyzer runs.
  const baselineOption = options.baseline === undefined ? config?.baseline : options.baseline;
  const baselineReference = baselineOption ? loadBaselineReference(directory, baselineOption) : null;

  const offline = options.offline ?? process.env.VUE_DOCTOR_OFFLINE === "1";
  const debug = options.onDebug ?? (() => {});
  debug("config", config ? `resolved ${JSON.stringify(config)}` : "none (defaults)");
  debug(
    "project",
    `${project.projectName} framework=${project.framework} vue=${project.vueVersion ?? "none"} typescript=${project.hasTypeScript} sourceFiles=${project.sourceFileCount}`,
  );
  if (baselineReference) {
    debug("baseline", `${baselineReference.fingerprints.size} fingerprints from ${baselineReference.baselinePath}`);
  }
  if (offline) debug("network", "offline: network features disabled");
  const logCommand =
    (namespace: string) =>
    (argv: string[], cwd: string): void =>
      debug(namespace, `exec ${JSON.stringify(argv)} (cwd: ${cwd})`);
  // A monorepo root that is itself a project leaves the files of its nested workspaces to their own scans.
  const nestedWorkspaces = listNestedWorkspaceDirectories(directory);
  if (nestedWorkspaces.length > 0) {
    debug("project", `leaving ${nestedWorkspaces.length} nested workspaces to their own scans`);
  }
  const isDiffMode = (options.includePaths ?? []).length > 0;
  const includePaths = (options.includePaths ?? []).filter(
    (filePath) => !isInsideAnyDirectory(directory, filePath, nestedWorkspaces),
  );
  const vueIncludePaths = computeVueIncludePaths(includePaths);
  if (isDiffMode) debug("diff", `${includePaths.length} changed files (${vueIncludePaths.length} .vue)`);
  const skipped: SkippedAnalyzer[] = [];
  const timings: Record<string, number> = {};

  const runAnalyzer = async (
    analyzer: AnalyzerName,
    run: () => Promise<Diagnostic[]>,
  ): Promise<Diagnostic[]> => {
    const analyzerStart = performance.now();
    options.onProgress?.({ type: "start", analyzer });
    try {
      const diagnostics = await run();
      const durationMs = Math.round(performance.now() - analyzerStart);
      timings[analyzer] = durationMs;
      options.onProgress?.({ type: "done", analyzer, durationMs, count: diagnostics.length });
      debug(analyzer, `${diagnostics.length} findings in ${durationMs}ms`);
      return diagnostics;
    } catch (error) {
      const durationMs = Math.round(performance.now() - analyzerStart);
      const reason = errorMessage(error);
      timings[analyzer] = durationMs;
      skipped.push({ analyzer, reason });
      options.onProgress?.({ type: "fail", analyzer, durationMs, reason });
      debug(analyzer, `failed after ${durationMs}ms: ${reason}`);
      return [];
    }
  };

  // Explicit options win over the project config.
  const shouldLint = (options.lint ?? config?.lint) !== false;
  const shouldTemplateLint = options.templateLint ?? shouldLint;
  const shouldDeadCode = (options.deadCode ?? config?.deadCode) !== false && !isDiffMode;

  const linterConfig =
    shouldLint || shouldTemplateLint
      ? resolveEffectiveLinterConfig(readProjectLinterConfig(directory), config)
      : { templateRules: {}, disabledOwnRules: new Set<string>(), sources: [] };
  if (linterConfig.sources.length > 0) {
    debug("config", `project linter settings from ${linterConfig.sources.join(", ")}`);
  }

  // Rule options: `[severity, { ... }]` config entries on top of what the server rules need to know
  // about the rest of the project (auth helpers in server/utils, the session cookie's SameSite).
  const ruleOptions = shouldLint
    ? mergeRuleOptions(
        project.framework === "nuxt" || project.framework === "nitro"
          ? inferServerRuleOptions(directory, project.framework === "nitro" ? findNitroServerDirectory(directory) : undefined)
          : {},
        resolveConfiguredRuleOptions(config, logger.warn),
      )
    : {};
  if (Object.keys(ruleOptions).length > 0) debug("lint", `rule options ${JSON.stringify(ruleOptions)}`);
  // Off-by-default (preview) rules run only when a `rules` entry names them.
  const optedInRules = resolveRunnableRules(config);
  if (optedInRules.size > 0) debug("config", `opted-in preview rules: ${[...optedInRules].join(", ")}`);

  const cacheContexts =
    (options.cache ?? config?.cache) === false
      ? null
      : computeCacheContexts(
          directory,
          project,
          ruleOptions,
          linterConfig.disabledOwnRules,
          linterConfig.templateRules,
          optedInRules,
        );
  const cache = cacheContexts
    ? openAnalysisCache(directory, cacheContexts, (message) => debug("cache", message))
    : null;
  // With the cache, analyzers receive explicit file lists so that unchanged files can be skipped.
  // The project is listed (git ls-files or a directory walk) at most once per run, and only when needed.
  let projectSourceFiles: string[] | null = null;
  const getProjectSourceFiles = (): string[] => (projectSourceFiles ??= listProjectSourceFiles(directory));
  let cacheTargets: string[] | null = null;
  const getCacheTargets = (): string[] => {
    cacheTargets ??= isDiffMode
      ? vueIncludePaths
      : nestedWorkspaces.length > 0
        ? listProjectSourceFiles(directory, nestedWorkspaces)
        : getProjectSourceFiles();
    return cacheTargets;
  };
  // Without nested workspaces the analyzers walk the project themselves; with them, they get the
  // explicit file list that leaves those out (an uncached full scan of a root project).
  const hasNestedWorkspaces = nestedWorkspaces.length > 0;

  const lintPromise = shouldLint
    ? runAnalyzer("lint", async () => {
        const nodeBinaryPath = resolveNodeForOxlint();
        if (!nodeBinaryPath) {
          throw new Error(
            `Lint checks require Node.js ${OXLINT_NODE_REQUIREMENT}. Detected ${process.version}. Install Node 22.12+ or 24+ (https://nodejs.org) or use your version manager (nvm, fnm, volta).`,
          );
        }
        const hostErrorFiles = new Set<string>();
        let hasUnattributedHostError = false;
        const lint = (paths: string[] | undefined) =>
          runOxlint(
            directory,
            project.hasTypeScript,
            project.framework,
            paths,
            nodeBinaryPath,
            logCommand("lint"),
            ruleOptions,
            linterConfig.disabledOwnRules,
            optedInRules,
            (filePath, reason) => {
              const normalized = filePath ? normalizeRelativePath(filePath) : "";
              if (normalized) hostErrorFiles.add(normalized);
              else hasUnattributedHostError = true;
              const detail = normalized ? `${normalized}: ${reason}` : reason;
              skipped.push({ analyzer: "lint", reason: detail });
              debug("lint", `host error${normalized ? ` on ${normalized}` : ""}: ${reason}`);
            },
          );
        if (!cache) return lint(isDiffMode ? vueIncludePaths : hasNestedWorkspaces ? getCacheTargets() : undefined);
        return cache.analyzeFiles("lint", getCacheTargets(), lint, {
          shouldSkipCache: (relativePath) => hasUnattributedHostError || hostErrorFiles.has(relativePath),
        });
      })
    : Promise.resolve([]);

  const templatePromise = shouldTemplateLint
    ? runAnalyzer("template", () => {
        const lintTemplates = (paths: string[] | undefined) =>
          runEslintVue(directory, paths, project.framework, linterConfig.templateRules, undefined, optedInRules, ruleOptions);
        if (!cache && !hasNestedWorkspaces) return lintTemplates(isDiffMode ? vueIncludePaths : undefined);
        const vueFiles = getCacheTargets().filter((filePath) => filePath.endsWith(".vue"));
        if (!cache) return lintTemplates(vueFiles);
        return cache.analyzeFiles("template", vueFiles, lintTemplates);
      })
    : Promise.resolve([]);

  const deadCodePromise = shouldDeadCode
    ? runAnalyzer("dead-code", async () => {
        const deadCode = () => runKnip(directory, logCommand("dead-code"), options.knipSession);
        if (project.framework === "nuxt" && isUnpreparedNuxtProject(directory)) {
          // Never cached: once `nuxi prepare` has run, the next scan must analyse again.
          const found = await deadCode();
          skipped.push({ analyzer: "dead-code", reason: UNPREPARED_NUXT_REASON });
          return found.filter((diagnostic) => !NUXT_TYPES_DEPENDENT_KNIP_RULES.has(diagnostic.rule));
        }
        if (!cache || !cacheContexts) return deadCode();
        // The cached entry is this project's share of the monorepo run; its key covers every file
        // the run reads, so a warm cache skips knip (and the shared run is never started) for all projects.
        const deadCodeKey = computeDeadCodeKey(directory, `${cacheContexts["dead-code"]}:monorepo`, (root) =>
          root === directory ? getProjectSourceFiles() : listProjectSourceFiles(root),
        );
        return cache.analyzeProject(deadCodeKey, deadCode);
      })
    : Promise.resolve([]);

  const fsRules = getEnabledFsRules(project.framework, optedInRules);
  const projectPromise =
    options.projectChecks !== false && fsRules.length > 0
      ? runAnalyzer("project", async () => {
          const listing = listProjectFiles(directory, nestedWorkspaces);
          const run = () => runProjectChecks(directory, project.framework, fsRules, listing);
          const found = cache
            ? await cache.analyzeWithInputs(
                computeProjectListingKey(listing, project.framework),
                (inputKey) => snapshotProjectInput(directory, inputKey),
                run,
              )
            : run().diagnostics;
          // Diff mode: like every other analyzer, report only what is in the changed files.
          if (!isDiffMode) return found;
          const changed = new Set(includePaths.map(normalizeRelativePath));
          return found.filter((diagnostic) => changed.has(normalizeRelativePath(diagnostic.filePath)));
        })
      : Promise.resolve([]);

  const shouldAudit = (options.audit ?? config?.audit?.enabled) === true;
  const auditPromise = shouldAudit
    ? runAnalyzer("audit", async () => {
        // The only analyzer that needs the network; offline always wins, even over an explicit opt-in.
        if (offline) throw new Error("skipped because --offline (or VUE_DOCTOR_OFFLINE=1) forbids the network access OSV.dev needs");
        const found = await runAudit(directory, {
          fetch: options.auditFetch,
          cacheDirectory: cacheContexts ? resolveCacheDirectory(directory) : null,
        });
        // Diff mode: like every other analyzer, report only what is in the changed files.
        if (!isDiffMode) return found;
        const changed = new Set(includePaths.map(normalizeRelativePath));
        return found.filter((diagnostic) => changed.has(normalizeRelativePath(diagnostic.filePath)));
      })
    : Promise.resolve([]);

  const [lintDiagnostics, templateDiagnostics, deadCodeDiagnostics, projectDiagnostics, auditDiagnostics] =
    await Promise.all([lintPromise, templatePromise, deadCodePromise, projectPromise, auditPromise]);
  if (cache) {
    cache.save();
    const { hits, misses } = cache.stats;
    debug(
      "cache",
      `${cache.stats.directory}: lint ${hits.lint} hits/${misses.lint} misses, template ${hits.template}/${misses.template}, dead code ${hits["dead-code"]}/${misses["dead-code"]}, project ${hits.project}/${misses.project}`,
    );
  }

  const combinedDiagnostics = combineDiagnostics(
    [...lintDiagnostics, ...templateDiagnostics, ...projectDiagnostics, ...auditDiagnostics],
    deadCodeDiagnostics,
    directory,
    isDiffMode,
    config,
  );

  if (!isDiffMode && config?.overrides) {
    const files = listProjectFiles(directory, nestedWorkspaces).projectFiles;
    config.overrides.forEach((override, index) => {
      const matchers = override.files.map(compileGlobPattern);
      if (!files.some((filePath) => matchers.some((matches) => matches(filePath)))) {
        logger.warn(`Config "overrides[${index}]" matches no file (${override.files.join(", ")}); remove it if it is stale.`);
      }
    });
  }

  const suppression = applySuppressions(
    combinedDiagnostics,
    directory,
    ruleIdReporter,
    options.inlineDisables === false,
  );
  // Fingerprints first: they number identical findings in a file, so they must see all of them.
  let diagnostics = addFingerprints(suppression.diagnostics, directory, suppression.wouldBeSuppressed);

  let outsideChangedLines: number | undefined;
  if (options.changedLines) {
    const kept = keepChangedLineFindings(diagnostics, options.changedLines);
    outsideChangedLines = diagnostics.length - kept.length;
    diagnostics = kept;
    debug("diff", `${outsideChangedLines} findings outside the changed lines left out`);
  }

  let baseline: BaselineSummary | undefined;
  if (baselineReference) {
    const { baselinePath, fingerprints } = baselineReference;
    const applied = applyBaseline(diagnostics, fingerprints, baselinePath, isDiffMode);
    diagnostics = applied.diagnostics;
    baseline = applied.summary;
  }

  debug(
    "results",
    `${combinedDiagnostics.length} findings after config, ${suppression.suppressed.count} suppressed${suppression.unsuppressed ? ` (inline disables ignored: ${suppression.unsuppressed.count} kept)` : ""}, ${diagnostics.length} reported`,
  );
  const {
    score,
    label,
    version: scoreVersion,
    rawScore,
    cap: scoreCap,
    categories: categoryScores,
    impact,
  } = calculateScore(diagnostics, {
    // Diff mode only sees findings of the changed files. Outside git the count is not known up front.
    sourceFiles: isDiffMode ? vueIncludePaths.length : project.sourceFileCount || getProjectSourceFiles().length,
  });
  timings.total = Math.round(performance.now() - startTime);

  return {
    project,
    diagnostics,
    suppressed: suppression.suppressed,
    ...(suppression.unsuppressed ? { unsuppressed: suppression.unsuppressed } : {}),
    foreignDirectives: suppression.foreignDirectives,
    score,
    label,
    scoreVersion,
    rawScore,
    scoreCap,
    categoryScores,
    impact,
    skipped,
    timings,
    isDiffMode,
    includePaths,
    offline,
    ...(cache ? { cache: cache.stats } : {}),
    ...(baseline ? { baseline } : {}),
    ...(outsideChangedLines === undefined ? {} : { outsideChangedLines }),
  };
};
