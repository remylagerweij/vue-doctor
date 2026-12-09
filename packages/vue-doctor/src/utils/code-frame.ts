import fs from "node:fs";
import path from "node:path";
import { getRuleMeta } from "../plugin/registry.js";
import { maskSecrets } from "../report/mask-secrets.js";
import type { Diagnostic } from "../types.js";

export const DEFAULT_CODE_FRAME_CONTEXT_LINES = 2;
export const DEFAULT_CODE_FRAME_MAX_LINE_LENGTH = 200;

const PRIVATE_KEY_HEADER_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const ENV_FILE_PATTERN = /(?:^|\/)\.env(?:\.|$)/i;

export interface CodeFrameOptions {
  contextLines?: number;
  maxLineLength?: number;
}

export const isInsideDirectory = (parent: string, child: string): boolean => {
  const relative = path.relative(parent, child);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

/** Reads source lines read-only, once per file; unreadable or out-of-root files return `null`. */
export const createSourceLineReader = (projectRoot: string): ((relativeFile: string) => string[] | null) => {
  const resolvedRoot = path.resolve(projectRoot);
  const cache = new Map<string, string[] | null>();

  return (relativeFile: string): string[] | null => {
    const cached = cache.get(relativeFile);
    if (cached !== undefined) return cached;

    const absolute = path.resolve(resolvedRoot, relativeFile);
    let lines: string[] | null = null;
    if (isInsideDirectory(resolvedRoot, absolute)) {
      try {
        lines = fs.readFileSync(absolute, "utf-8").split(/\r?\n/);
      } catch {
        lines = null;
      }
    }
    cache.set(relativeFile, lines);
    return lines;
  };
};

/**
 * Formats a compact line-numbered code frame centered around 1-based `line`.
 * Long lines (minified code, data URIs) are truncated at `maxLineLength`.
 */
export const buildCodeFrame = (
  sourceLines: readonly string[] | null,
  line: number,
  options: CodeFrameOptions = {},
): string | undefined => {
  if (!sourceLines || line < 1 || line > sourceLines.length) return undefined;
  const contextLines = options.contextLines ?? DEFAULT_CODE_FRAME_CONTEXT_LINES;
  const maxLineLength = options.maxLineLength ?? DEFAULT_CODE_FRAME_MAX_LINE_LENGTH;

  const first = Math.max(1, line - contextLines);
  const last = Math.min(sourceLines.length, line + contextLines);
  const gutterWidth = String(last).length;
  const frame: string[] = [];

  for (let lineNumber = first; lineNumber <= last; lineNumber++) {
    const text = sourceLines[lineNumber - 1];
    const shown = text.length > maxLineLength ? `${text.slice(0, maxLineLength)}…` : text;
    frame.push(`${lineNumber === line ? ">" : " "} ${String(lineNumber).padStart(gutterWidth)} | ${shown}`);
  }

  return frame.join("\n");
};

/**
 * Returns true when a diagnostic belongs to a credential/secret/env rule whose source lines
 * must never be rendered in terminal or report code frames.
 */
export const isSecretRule = (
  diagnostic: Pick<Diagnostic, "plugin" | "rule" | "filePath">,
): boolean => {
  const meta = getRuleMeta(diagnostic.plugin, diagnostic.rule);
  if (meta?.critical === true) return true;

  const ruleLower = diagnostic.rule.toLowerCase();
  const idLower = meta?.id.toLowerCase() ?? "";
  if (
    ruleLower.includes("secret") ||
    idLower.includes("secret") ||
    idLower === "no-committed-env" ||
    idLower === "no-sensitive-public-file"
  ) {
    return true;
  }

  return ENV_FILE_PATTERN.test(diagnostic.filePath.replaceAll("\\", "/"));
};

/**
 * Builds a compact code frame for `--verbose` terminal output, returning `undefined` when the
 * finding is a secret/env rule or when `maskSecrets` detects credential-like content on the lines.
 */
export const buildSafeVerboseCodeFrame = (
  diagnostic: Pick<Diagnostic, "plugin" | "rule" | "filePath" | "line">,
  readSource: (relativeFile: string) => string[] | null,
): string | undefined => {
  if (diagnostic.line < 1 || isSecretRule(diagnostic)) return undefined;

  const frame = buildCodeFrame(readSource(diagnostic.filePath), diagnostic.line, {
    contextLines: 1,
    maxLineLength: 140,
  });
  if (!frame) return undefined;

  if (maskSecrets(frame) !== frame || PRIVATE_KEY_HEADER_PATTERN.test(frame)) {
    return undefined;
  }

  return frame;
};
