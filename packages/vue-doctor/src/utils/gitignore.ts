import fs from "node:fs";
import path from "node:path";

interface CompiledGitignoreRule {
  baseDir: string;
  negated: boolean;
  directoryOnly: boolean;
  regex: RegExp;
}

const REGEX_META_CHARS = /[.+^${}()|[\]\\]/g;

const escapeRegExp = (value: string): string => value.replace(REGEX_META_CHARS, "\\$&");

const normalizePosixPath = (filePath: string): string =>
  filePath.replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+|\/+$/g, "");

const isEscapedAt = (text: string, index: number): boolean => {
  let backslashes = 0;
  let cursor = index - 1;
  while (cursor >= 0 && text[cursor] === "\\") {
    backslashes++;
    cursor--;
  }
  return backslashes % 2 === 1;
};

const stripTrailingUnescapedSpaces = (line: string): string => {
  let end = line.length;
  while (end > 0 && line[end - 1] === " " && !isEscapedAt(line, end - 1)) {
    end--;
  }
  return line.slice(0, end);
};

const hasUnescapedSlash = (pattern: string): boolean => {
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === "\\" && i + 1 < pattern.length) {
      i++;
      continue;
    }
    if (pattern[i] === "/") return true;
  }
  return false;
};

const findClosingBracket = (pattern: string, openIndex: number): number => {
  let index = openIndex + 1;
  if (index < pattern.length && (pattern[index] === "!" || pattern[index] === "^")) index++;
  if (index < pattern.length && pattern[index] === "]") index++;
  while (index < pattern.length) {
    if (pattern[index] === "\\" && index + 1 < pattern.length) {
      index += 2;
      continue;
    }
    if (pattern[index] === "/") return -1;
    if (pattern[index] === "]") return index;
    index++;
  }
  return -1;
};

const translateCharClass = (content: string): string => {
  let result = "[";
  let index = 0;
  if (content[0] === "!" || content[0] === "^") {
    result += "^";
    index = 1;
  }
  while (index < content.length) {
    const ch = content[index];
    if (ch === "\\" && index + 1 < content.length) {
      result += `\\${content[index + 1]}`;
      index += 2;
      continue;
    }
    result += ch === "\\" ? "\\\\" : ch;
    index++;
  }
  result += "]";
  return result;
};

const collapseConsecutiveGlobstars = (pattern: string): string =>
  pattern.replace(/\/\*\*(\/\*\*)+/g, "/**");

const globToRegExp = (rawPattern: string, anchored: boolean): RegExp => {
  const pattern = collapseConsecutiveGlobstars(rawPattern);
  let body = "";
  let index = 0;

  while (index < pattern.length) {
    const ch = pattern[index];

    if (ch === "\\" && index + 1 < pattern.length) {
      body += escapeRegExp(pattern[index + 1]);
      index += 2;
      continue;
    }

    if (ch === "*" && pattern[index + 1] === "*") {
      const atStart = index === 0;
      const beforeSlash = index > 0 && pattern[index - 1] === "/";
      const afterIndex = index + 2;
      const atEnd = afterIndex === pattern.length;
      const afterSlash = pattern[afterIndex] === "/";

      if (atStart && atEnd) {
        body += ".*";
        index = afterIndex;
        continue;
      }
      if (atStart && afterSlash) {
        body += "(?:.+/)?";
        index = afterIndex + 1;
        continue;
      }
      if (beforeSlash && afterSlash) {
        // The preceding "/" was already emitted; match zero or more subdirectories plus "/".
        body += "(?:.+/)?";
        index = afterIndex + 1;
        continue;
      }
      if (beforeSlash && atEnd) {
        body += ".+";
        index = afterIndex;
        continue;
      }
      // Consecutive asterisks not bounded by slashes behave as single-segment wildcards.
      let endStars = afterIndex;
      while (endStars < pattern.length && pattern[endStars] === "*") endStars++;
      body += "[^/]*";
      index = endStars;
      continue;
    }

    if (ch === "*") {
      body += "[^/]*";
      index++;
      continue;
    }

    if (ch === "?") {
      body += "[^/]";
      index++;
      continue;
    }

    if (ch === "[") {
      const closeIndex = findClosingBracket(pattern, index);
      if (closeIndex !== -1) {
        body += `(?!/)${translateCharClass(pattern.slice(index + 1, closeIndex))}`;
        index = closeIndex + 1;
        continue;
      }
    }

    body += escapeRegExp(ch);
    index++;
  }

  return anchored ? new RegExp(`^${body}$`) : new RegExp(`(?:^|/)${body}$`);
};

const parsePatternLine = (rawLine: string, baseDir: string): CompiledGitignoreRule | null => {
  const line = stripTrailingUnescapedSpaces(rawLine);
  if (!line || line.startsWith("#")) return null;

  let negated = false;
  let pattern = line;
  if (pattern.startsWith("!")) {
    negated = true;
    pattern = pattern.slice(1);
  }
  if (!pattern) return null;

  let directoryOnly = false;
  if (pattern.endsWith("/") && !isEscapedAt(pattern, pattern.length - 1)) {
    directoryOnly = true;
    pattern = pattern.replace(/\/+$/, "");
  }
  if (!pattern) return null;

  const anchored = hasUnescapedSlash(pattern);
  if (pattern.startsWith("/")) {
    pattern = pattern.slice(1);
  }
  if (!pattern) return null;

  return {
    baseDir,
    negated,
    directoryOnly,
    regex: globToRegExp(pattern, anchored),
  };
};

export interface GitignoreMatcher {
  /** Adds rules from a `.gitignore` file content scoped to `baseDir` (relative to root, `""` for root). */
  addRules: (content: string, baseDir?: string) => void;
  /** Returns true if `relativePath` (POSIX relative to root) is ignored. */
  ignores: (relativePath: string, isDirectory?: boolean) => boolean;
}

const evaluateRules = (
  rules: readonly CompiledGitignoreRule[],
  relativePath: string,
  isDirectory: boolean,
): boolean => {
  let ignored = false;
  for (const rule of rules) {
    if (rule.directoryOnly && !isDirectory) continue;

    let scopedPath: string;
    if (rule.baseDir === "") {
      scopedPath = relativePath;
    } else if (relativePath.startsWith(`${rule.baseDir}/`)) {
      scopedPath = relativePath.slice(rule.baseDir.length + 1);
    } else {
      continue;
    }

    if (rule.regex.test(scopedPath)) {
      ignored = !rule.negated;
    }
  }
  return ignored;
};

/**
 * Creates a standalone `.gitignore` matcher supporting root and nested `.gitignore` files,
 * comments (`#`), negations (`!`), directory-only patterns (trailing `/`), anchored patterns
 * (leading/middle `/`), and `*`, `**`, `?`, `[...]` globs.
 */
export const createGitignoreMatcher = (): GitignoreMatcher => {
  const rulesByDir = new Map<string, CompiledGitignoreRule[]>();
  const orderedDirs: string[] = [];
  let cachedRules: CompiledGitignoreRule[] | null = null;

  const getOrderedRules = (): readonly CompiledGitignoreRule[] => {
    if (!cachedRules) {
      cachedRules = orderedDirs.flatMap((dir) => rulesByDir.get(dir) ?? []);
    }
    return cachedRules;
  };

  const addRules = (content: string, baseDir = ""): void => {
    const normalizedBase = normalizePosixPath(baseDir);
    const parsed: CompiledGitignoreRule[] = [];
    for (const rawLine of content.split(/\r?\n/)) {
      const rule = parsePatternLine(rawLine, normalizedBase);
      if (rule) parsed.push(rule);
    }
    if (parsed.length === 0) return;

    cachedRules = null;
    const existing = rulesByDir.get(normalizedBase);
    if (existing) {
      existing.push(...parsed);
    } else {
      rulesByDir.set(normalizedBase, parsed);
      orderedDirs.push(normalizedBase);
      // Shallowest base directories first so nested `.gitignore` files override parent ones.
      orderedDirs.sort((left, right) => {
        if (left === right) return 0;
        if (left === "") return -1;
        if (right === "") return 1;
        const leftDepth = left.split("/").length;
        const rightDepth = right.split("/").length;
        return leftDepth - rightDepth || left.localeCompare(right);
      });
    }
  };

  const ignores = (relativePath: string, isDirectory = false): boolean => {
    const normalized = normalizePosixPath(relativePath);
    if (!normalized) return false;

    const activeRules = getOrderedRules();
    if (activeRules.length === 0) return false;

    const segments = normalized.split("/");
    // Git never descends into an ignored directory, so any ignored ancestor excludes descendants.
    let prefix = "";
    for (let i = 0; i < segments.length - 1; i++) {
      prefix = prefix ? `${prefix}/${segments[i]}` : segments[i];
      if (evaluateRules(activeRules, prefix, true)) {
        return true;
      }
    }

    return evaluateRules(activeRules, normalized, isDirectory);
  };

  return { addRules, ignores };
};

/**
 * Creates a lazy-loading `.gitignore` matcher bound to `rootDirectory`. As paths are queried,
 * `.gitignore` files in `rootDirectory` and along ancestor directories are read and cached once.
 */
export const createProjectGitignoreMatcher = (rootDirectory: string): GitignoreMatcher => {
  const matcher = createGitignoreMatcher();
  const loadedDirs = new Set<string>();

  const ensureDirLoaded = (relativeDir: string): void => {
    const normalizedDir = normalizePosixPath(relativeDir);
    if (loadedDirs.has(normalizedDir)) return;
    loadedDirs.add(normalizedDir);

    const gitignorePath = normalizedDir
      ? path.join(rootDirectory, normalizedDir, ".gitignore")
      : path.join(rootDirectory, ".gitignore");
    try {
      const content = fs.readFileSync(gitignorePath, "utf-8");
      matcher.addRules(content, normalizedDir);
    } catch {
      // Missing or unreadable .gitignore is ignored.
    }
  };

  return {
    addRules: matcher.addRules,
    ignores: (relativePath: string, isDirectory = false): boolean => {
      const normalized = normalizePosixPath(relativePath);
      if (!normalized) return false;

      ensureDirLoaded("");
      const segments = normalized.split("/");
      let prefix = "";
      for (let i = 0; i < segments.length - 1; i++) {
        prefix = prefix ? `${prefix}/${segments[i]}` : segments[i];
        ensureDirLoaded(prefix);
      }

      return matcher.ignores(normalized, isDirectory);
    },
  };
};
