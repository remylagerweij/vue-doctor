import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RuleOptionsById, TemplateRuleOverrides } from "../plugin/registry.js";
import type { Diagnostic, Framework } from "../types.js";
import {
  lintVueBatch,
  toProjectRelativePath,
  type EslintBatchResult,
  type EslintWorkerRequest,
  type EslintWorkerResponse,
} from "./eslint-vue-core.js";
import { createProjectGitignoreMatcher } from "./gitignore.js";
import { readProjectLinterConfig } from "./project-linter-config.js";

export const ESLINT_WORKER_FILE_THRESHOLD = 24;
export const DEFAULT_ESLINT_BATCH_TIMEOUT_MS = 60_000;
const MAX_ESLINT_WORKERS = 4;

const ALWAYS_IGNORED_DIRECTORY_NAMES = new Set([
  ".git",
  "node_modules",
  "dist",
  ".nuxt",
  ".output",
  "coverage",
]);

export interface EslintWorkerOptions {
  /** Force worker pool on/off (default: auto when > 24 `.vue` files and built `eslint-worker.js` exists). */
  useWorkers?: boolean;
  /** Override path to `eslint-worker.js` (primarily for unit tests). */
  workerPath?: string;
  /** Per-batch timeout in milliseconds (default: 60,000). */
  batchTimeoutMs?: number;
  /** Minimum `.vue` file count before using worker threads (default: 24). */
  workerThreshold?: number;
}

export const resolveEslintWorkerCount = (
  batchCount: number,
  parallelism: number = os.availableParallelism(),
): number => {
  const cpuBudget = Math.min(Math.max(parallelism - 1, 1), MAX_ESLINT_WORKERS);
  return Math.min(cpuBudget, Math.max(1, batchCount));
};

export const shardFilesIntoBatches = (files: readonly string[], workerCount: number): string[][] => {
  if (files.length === 0) return [];
  const targetBatches = Math.max(workerCount, Math.min(files.length, workerCount * 2));
  const batchSize = Math.max(1, Math.ceil(files.length / targetBatches));
  const batches: string[][] = [];
  for (let index = 0; index < files.length; index += batchSize) {
    batches.push(files.slice(index, index + batchSize));
  }
  return batches;
};

const resolveSiblingWorkerPath = (): string | null => {
  const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.join(currentDirectory, "eslint-worker.js");
  return fs.existsSync(candidate) ? candidate : null;
};

const discoverVueFiles = (rootDirectory: string): string[] => {
  const matcher = createProjectGitignoreMatcher(rootDirectory);
  const discovered: string[] = [];

  const walk = (directory: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (ALWAYS_IGNORED_DIRECTORY_NAMES.has(entry.name)) continue;
      const fullPath = path.join(directory, entry.name);
      const relativePath = toProjectRelativePath(rootDirectory, fullPath);
      const isDirectory = entry.isDirectory();
      if (matcher.ignores(relativePath, isDirectory)) continue;
      if (isDirectory) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".vue")) {
        discovered.push(relativePath);
      }
    }
  };

  walk(rootDirectory);
  return discovered
    .sort()
    .map((relativePath) => path.resolve(rootDirectory, relativePath));
};

const resolveFilesToLint = (rootDirectory: string, includePaths: string[]): string[] => {
  const matcher = createProjectGitignoreMatcher(rootDirectory);
  const seen = new Set<string>();
  const resolved: string[] = [];

  for (const filePath of includePaths) {
    if (!filePath.endsWith(".vue")) continue;
    const absolutePath = path.resolve(rootDirectory, filePath);
    const relativePath = path.relative(rootDirectory, absolutePath);
    if (
      relativePath.startsWith("..") ||
      path.isAbsolute(relativePath) ||
      !fs.existsSync(absolutePath)
    ) {
      continue;
    }
    const posixRelative = relativePath.split(path.sep).join("/");
    if (matcher.ignores(posixRelative, false)) continue;
    if (!seen.has(absolutePath)) {
      seen.add(absolutePath);
      resolved.push(absolutePath);
    }
  }

  return resolved;
};

const runBatchesInWorkers = async (
  workerPath: string,
  rootDirectory: string,
  files: string[],
  framework: Framework,
  templateRuleOverrides: TemplateRuleOverrides,
  batchTimeoutMs: number,
  optedInRules?: ReadonlySet<string>,
  ruleOptions?: RuleOptionsById,
): Promise<EslintBatchResult[]> => {
  const { Worker } = await import("node:worker_threads");
  const cpuBudget = Math.min(Math.max(os.availableParallelism() - 1, 1), MAX_ESLINT_WORKERS);
  const batches = shardFilesIntoBatches(files, cpuBudget);
  const workerCount = resolveEslintWorkerCount(batches.length);

  const results: EslintBatchResult[] = Array.from({ length: batches.length });
  const workers = Array.from({ length: workerCount }, () => new Worker(workerPath));
  let nextBatchIndex = 0;
  let nextRequestId = 1;
  let aborted = false;

  const dispatchBatch = (
    worker: import("node:worker_threads").Worker,
    request: EslintWorkerRequest,
  ): Promise<EslintBatchResult> =>
    new Promise<EslintBatchResult>((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        clearTimeout(timer);
        worker.off("message", onMessage);
        worker.off("error", onError);
        worker.off("exit", onExit);
      };

      const onMessage = (response: EslintWorkerResponse) => {
        if (response.id !== request.id || settled) return;
        settled = true;
        cleanup();
        if (response.ok) resolve(response.result);
        else reject(new Error(response.error));
      };

      const onError = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };

      const onExit = (code: number) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`eslint-worker exited unexpectedly with code ${code}`));
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        void worker.terminate();
        reject(new Error(`eslint-plugin-vue worker batch timed out after ${batchTimeoutMs}ms`));
      }, batchTimeoutMs);

      worker.on("message", onMessage);
      worker.on("error", onError);
      worker.on("exit", onExit);
      worker.postMessage(request);
    });

  try {
    const runWorkerLoop = async (worker: import("node:worker_threads").Worker): Promise<void> => {
      while (!aborted && nextBatchIndex < batches.length) {
        const batchIndex = nextBatchIndex++;
        const request: EslintWorkerRequest = {
          id: nextRequestId++,
          rootDirectory,
          files: batches[batchIndex],
          framework,
          templateRuleOverrides,
          ...(optedInRules && optedInRules.size > 0 ? { optedInRules: [...optedInRules] } : {}),
          ...(ruleOptions ? { ruleOptions } : {}),
        };
        results[batchIndex] = await dispatchBatch(worker, request);
      }
    };

    await Promise.all(workers.map((worker) => runWorkerLoop(worker)));
    return results;
  } catch (error) {
    aborted = true;
    throw error;
  } finally {
    aborted = true;
    await Promise.allSettled(workers.map((worker) => worker.terminate()));
  }
};

/**
 * Runs eslint-plugin-vue's template rules with a flat config built on our own bundled
 * ESLint, plugin and parser. The scanned project's ESLint install and config are never executed
 * (non-Security `vue/*` rule overrides and options are read statically via `readProjectLinterConfig`).
 * Shards batches across worker threads when > 24 `.vue` files are analyzed from the built bundle;
 * falls back cleanly to in-process execution otherwise.
 * Throws when ESLint itself fails so the caller can report the analyzer as skipped.
 */
export const runEslintVue = async (
  rootDirectory: string,
  includePaths?: string[],
  framework: Framework = "vite",
  templateRuleOverrides?: TemplateRuleOverrides,
  workerOptions?: EslintWorkerOptions,
  /** Off-by-default own rules the project config turns on (flat names). */
  optedInRules?: ReadonlySet<string>,
  /** Configured options of own rules, by flat name. */
  ruleOptions?: RuleOptionsById,
): Promise<Diagnostic[]> => {
  const files = includePaths
    ? resolveFilesToLint(rootDirectory, includePaths)
    : discoverVueFiles(rootDirectory);

  if (files.length === 0) return [];

  const resolvedOverrides = templateRuleOverrides ?? readProjectLinterConfig(rootDirectory).templateRules;
  const threshold = workerOptions?.workerThreshold ?? ESLINT_WORKER_FILE_THRESHOLD;
  const candidateWorkerPath = workerOptions?.workerPath ?? resolveSiblingWorkerPath();
  const allowWorkers =
    workerOptions?.useWorkers !== false &&
    files.length > threshold &&
    candidateWorkerPath !== null &&
    fs.existsSync(candidateWorkerPath) &&
    (workerOptions?.useWorkers === true || process.env.NODE_ENV !== "test");

  const batchResults: EslintBatchResult[] = allowWorkers
    ? await runBatchesInWorkers(
        candidateWorkerPath,
        rootDirectory,
        files,
        framework,
        resolvedOverrides,
        workerOptions?.batchTimeoutMs ?? DEFAULT_ESLINT_BATCH_TIMEOUT_MS,
        optedInRules,
        ruleOptions,
      )
    : [await lintVueBatch(rootDirectory, files, framework, resolvedOverrides, optedInRules, ruleOptions)];

  let totalResults = 0;
  let fatalResultsCount = 0;
  let firstFatalMessage: string | undefined;
  const diagnostics: Diagnostic[] = [];

  for (const batch of batchResults) {
    totalResults += batch.totalResults;
    fatalResultsCount += batch.fatalResultsCount;
    firstFatalMessage ??= batch.firstFatalMessage;
    diagnostics.push(...batch.diagnostics);
  }

  // Individual unparsable files are skipped below; failing on every file means the run is broken.
  if (totalResults > 0 && fatalResultsCount === totalResults) {
    throw new Error(`eslint-plugin-vue could not parse any file: ${firstFatalMessage ?? "unknown error"}`);
  }

  return diagnostics;
};
