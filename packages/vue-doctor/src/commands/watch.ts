import fs from "node:fs";
import path from "node:path";
import pc from "picocolors";
import { diagnose, type DiagnoseOptions, type DiagnoseResult } from "../core/diagnose.js";
import type { VueDoctorConfig } from "../types.js";
import { logger, output } from "../utils/logger.js";

export const DEFAULT_WATCH_DEBOUNCE_MS = 150;

const WATCH_IGNORED_DIRECTORY_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  ".nuxt",
  ".output",
  "coverage",
]);

const WATCH_SOURCE_PATTERN = /\.(?:vue|[cm]?[jt]sx?)$/i;

const WATCH_CONFIG_OR_ENV_PATTERN =
  /^(?:package\.json|package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|tsconfig(?:\.[^.]+)?\.json|\.gitignore|\.env(?:\..+)?|(?:vue-doctor|nuxt|vite|quasar|vue|eslint|oxlint)\.config\.[^.]+|\.eslintrc(?:\.[^.]+)?|\.oxlintrc\.json|knip\.(?:jsonc?|ts|config\.(?:ts|js))|\.knip\.jsonc?|(?:auto-imports|components)\.d\.ts)$/i;

const WATCH_TEMP_FILE_PATTERN = /(?:\.tmp|\.swp|\.swo|~|\.DS_Store|\.vue-doctor-fix-[a-f0-9]+\.tmp)$/i;

export interface WatchMetrics {
  score: number;
  errors: number;
  warnings: number;
}

export interface WatchOptions {
  lint?: boolean;
  templateLint?: boolean;
  projectChecks?: boolean;
  deadCode?: boolean;
  audit?: boolean;
  cache?: boolean;
  force?: boolean;
  offline?: boolean;
  inlineDisables?: boolean;
  config?: VueDoctorConfig | null;
  baseline?: string | null;
  debounceMs?: number;
  signal?: AbortSignal;
  onResult?: (result: DiagnoseResult, meta: { initial: boolean; changedFiles: string[] }) => void;
  diagnoseFn?: typeof diagnose;
  watchFn?: typeof fs.watch;
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

const formatSignedDelta = (delta: number): string => (delta > 0 ? `+${delta}` : `${delta}`);

/**
 * Returns true if a relative file path emitted by `fs.watch` should trigger an incremental re-scan.
 * Ignores dependency/build/VCS directories (`node_modules`, `.git`, `dist`, `.nuxt`, `.output`,
 * `coverage`), editor swap/temp files, and non-source/non-config files.
 */
export const shouldWatchFile = (filePath: string | null | undefined): boolean => {
  if (!filePath) return false;
  const normalized = filePath.replaceAll("\\", "/").replace(/^\.\//, "");
  if (!normalized) return false;

  const segments = normalized.split("/");
  if (segments.some((segment) => WATCH_IGNORED_DIRECTORY_SEGMENTS.has(segment))) {
    return false;
  }

  const basename = segments[segments.length - 1];
  if (!basename || basename.startsWith(".#") || WATCH_TEMP_FILE_PATTERN.test(basename)) {
    return false;
  }

  return WATCH_SOURCE_PATTERN.test(basename) || WATCH_CONFIG_OR_ENV_PATTERN.test(basename);
};

export const toWatchMetrics = (input: WatchMetrics | DiagnoseResult): WatchMetrics => {
  if ("diagnostics" in input) {
    let errors = 0;
    let warnings = 0;
    for (const diagnostic of input.diagnostics) {
      if (diagnostic.severity === "error") errors++;
      else warnings++;
    }
    return { score: input.score, errors, warnings };
  }
  return input;
};

/**
 * Formats a concise single-line delta summary comparing the current scan metrics to the previous scan.
 */
export const formatWatchDelta = (
  previous: WatchMetrics | DiagnoseResult | null,
  current: WatchMetrics | DiagnoseResult,
): string => {
  const cur = toWatchMetrics(current);
  if (!previous) {
    return `Score: ${cur.score} — ${plural(cur.errors, "error")}, ${plural(cur.warnings, "warning")}`;
  }

  const prev = toWatchMetrics(previous);
  const scoreDelta = cur.score - prev.score;
  const errorDelta = cur.errors - prev.errors;
  const warningDelta = cur.warnings - prev.warnings;

  const scorePart = scoreDelta === 0 ? `Score: ${cur.score}` : `Score: ${cur.score} (${formatSignedDelta(scoreDelta)})`;
  const errorPart =
    errorDelta === 0
      ? plural(cur.errors, "error")
      : `${plural(cur.errors, "error")} (${formatSignedDelta(errorDelta)})`;
  const warningPart =
    warningDelta === 0
      ? plural(cur.warnings, "warning")
      : `${plural(cur.warnings, "warning")} (${formatSignedDelta(warningDelta)})`;

  if (scoreDelta === 0 && errorDelta === 0 && warningDelta === 0) {
    return `${scorePart} (no change) — ${errorPart}, ${warningPart}`;
  }

  return `${scorePart} — ${errorPart}, ${warningPart}`;
};

/**
 * Runs an initial `diagnose` scan on `directoryInput`, then watches for file changes via
 * `fs.watch({ recursive: true })`, debouncing changes and re-running `diagnose` incrementally with
 * `AnalysisCache` enabled. Resolves cleanly when `options.signal` aborts or SIGINT/SIGTERM arrives.
 */
export const watchProject = async (directoryInput: string, options: WatchOptions = {}): Promise<void> => {
  const directory = path.resolve(directoryInput);
  const debounceMs = options.debounceMs ?? DEFAULT_WATCH_DEBOUNCE_MS;
  const runDiagnose = options.diagnoseFn ?? diagnose;
  const startWatch = options.watchFn ?? fs.watch;

  const diagnoseOptions: DiagnoseOptions = {
    lint: options.lint,
    templateLint: options.templateLint,
    projectChecks: options.projectChecks,
    deadCode: options.deadCode,
    audit: options.audit,
    cache: options.cache,
    force: options.force,
    offline: options.offline,
    inlineDisables: options.inlineDisables,
    config: options.config,
    baseline: options.baseline,
    onDebug: logger.debug,
  };

  let previousResult = await runDiagnose(directory, diagnoseOptions);
  output.line(`  ${formatWatchDelta(null, previousResult)} ${pc.dim(`(${previousResult.timings.total}ms)`)}`);
  options.onResult?.(previousResult, { initial: true, changedFiles: [] });

  if (options.signal?.aborted) {
    return;
  }

  logger.info(`Watching ${directory} for changes... (Press Ctrl+C to stop)`);

  await new Promise<void>((resolve) => {
    let closed = false;
    let isScanning = false;
    let rescanQueued = false;
    let debounceTimer: NodeJS.Timeout | undefined;
    const pendingFiles = new Set<string>();
    let watcher: fs.FSWatcher;

    const cleanup = (): void => {
      if (closed) return;
      closed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      options.signal?.removeEventListener("abort", onAbort);
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      try {
        watcher?.close();
      } catch {
        // Ignore watcher close errors during teardown.
      }
      resolve();
    };

    const onAbort = (): void => cleanup();
    const onSignal = (): void => cleanup();

    const triggerScan = async (): Promise<void> => {
      if (closed) return;
      if (isScanning) {
        rescanQueued = true;
        return;
      }

      isScanning = true;
      const changedFiles = [...pendingFiles];
      pendingFiles.clear();

      try {
        const preview =
          changedFiles.length <= 3
            ? changedFiles.join(", ")
            : `${changedFiles.slice(0, 3).join(", ")}, +${changedFiles.length - 3} more`;
        logger.dim(`Re-scanning (${preview})...`);

        const nextResult = await runDiagnose(directory, diagnoseOptions);
        if (!closed) {
          output.line(
            `  ${formatWatchDelta(previousResult, nextResult)} ${pc.dim(`(${nextResult.timings.total}ms)`)}`,
          );
          previousResult = nextResult;
          options.onResult?.(nextResult, { initial: false, changedFiles });
        }
      } catch (error) {
        if (!closed) {
          logger.error(`Watch scan failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      } finally {
        isScanning = false;
        if (rescanQueued && !closed) {
          rescanQueued = false;
          scheduleScan();
        }
      }
    };

    const scheduleScan = (): void => {
      if (closed) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined;
        void triggerScan();
      }, debounceMs);
    };

    const onFileEvent = (_eventType: string, filename: string | Buffer | null): void => {
      if (closed) return;
      const candidate = filename === null ? null : String(filename);
      if (!shouldWatchFile(candidate)) return;
      pendingFiles.add(candidate!.replaceAll("\\", "/"));
      scheduleScan();
    };

    try {
      watcher = startWatch(directory, { recursive: true }, onFileEvent);
    } catch {
      watcher = startWatch(directory, onFileEvent);
    }

    watcher.on("error", (error) => {
      if (!closed) {
        logger.warn(`Watcher error: ${error.message}`);
      }
    });

    options.signal?.addEventListener("abort", onAbort, { once: true });
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);
  });
};
