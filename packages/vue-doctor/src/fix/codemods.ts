/**
 * Deterministic codemods for `--fix`, one per rule, keyed by canonical rule ID.
 *
 * A codemod never scans a file on its own initiative: it receives the locations the analyzers
 * reported for its rule in that file and rewrites only the matches that contain one of them. Code
 * that was not reported (suppressed, disabled in the config, outside `--diff`, or simply a pattern
 * the rule does not flag) is left alone. Every codemod is idempotent: a fixed match no longer
 * matches (or is declined), so a second run with the same (now stale) locations changes nothing.
 */

import { PASSIVE_EVENT_NAMES } from "../plugin/constants.js";

/** Where a finding was reported: 1-based line and 1-based column in UTF-16 code units (0: unknown). */
export interface FixLocation {
  line: number;
  column: number;
}

export interface CodemodResult {
  code: string;
  /** Number of reported matches this codemod rewrote. */
  fixed: number;
}

export type CodemodSafety = "safe" | "unsafe";

export interface Codemod {
  /** Canonical rule ID (`ruleIdOf`) whose findings this codemod fixes. */
  ruleId: string;
  /**
   * Unit of the column the rule's analyzer reports: oxlint counts UTF-8 bytes, ESLint (the template
   * pass) UTF-16 code units. The runner converts to UTF-16 before calling `apply`.
   */
  columnUnit: "utf8" | "utf16";
  /** `"safe"` preserves runtime behaviour; `"unsafe"` may alter edge-case behaviour (`--unsafe`). */
  safety: CodemodSafety;
  /** One-line description for docs and `--fix` output. */
  description: string;
  /** Whether the codemod can run on this (project-relative) file. */
  appliesTo: (filePath: string) => boolean;
  apply: (source: string, locations: readonly FixLocation[]) => CodemodResult;
}

/** A pattern match in the source; `replacement: null` marks a match the codemod declines to rewrite. */
interface Candidate {
  start: number;
  end: number;
  replacement: string | null;
}

const SCRIPT_FILE_PATTERN = /\.(?:vue|[cm]?[jt]sx?)$/i;
const VUE_FILE_PATTERN = /\.vue$/i;
const STYLE_OR_SCRIPT_FILE_PATTERN = /\.(?:vue|[cm]?[jt]sx?|css|scss|sass|less)$/i;

const computeLineStarts = (source: string): number[] => {
  const starts = [0];
  for (let index = 0; index < source.length; index++) {
    if (source.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
};

const lineOfOffset = (lineStarts: readonly number[], offset: number): number => {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (lineStarts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
};

/**
 * Picks the candidates that correspond to reported findings. With a column, the candidate must
 * contain the reported position; without one (column 0), the line must contain exactly one
 * candidate, so an ambiguous line is left alone rather than guessed.
 */
const selectReported = (
  source: string,
  candidates: readonly Candidate[],
  locations: readonly FixLocation[],
): Set<Candidate> => {
  const selected = new Set<Candidate>();
  if (candidates.length === 0 || locations.length === 0) return selected;
  const lineStarts = computeLineStarts(source);
  for (const { line, column } of locations) {
    if (!Number.isInteger(line) || line < 1 || line > lineStarts.length) continue;
    if (column > 0) {
      const lineEnd = line < lineStarts.length ? lineStarts[line] : source.length;
      const offset = lineStarts[line - 1] + column - 1;
      if (offset >= lineEnd + 1) continue;
      const containing = candidates.filter((candidate) => candidate.start <= offset && offset < candidate.end);
      // Overlapping candidates are not expected; take the innermost one if they ever occur.
      const innermost = containing.sort((a, b) => a.end - a.start - (b.end - a.start))[0];
      if (innermost) selected.add(innermost);
      continue;
    }
    const onLine = candidates.filter(
      (candidate) =>
        lineOfOffset(lineStarts, candidate.start) <= line &&
        line <= lineOfOffset(lineStarts, Math.max(candidate.start, candidate.end - 1)),
    );
    if (onLine.length === 1) selected.add(onLine[0]);
  }
  return selected;
};

/** Rewrites the reported, non-declined candidates (back to front, so offsets stay valid). */
const applyCandidates = (
  source: string,
  candidates: readonly Candidate[],
  locations: readonly FixLocation[],
): CodemodResult => {
  const selected = [...selectReported(source, candidates, locations)]
    .filter((candidate) => candidate.replacement !== null)
    .sort((a, b) => b.start - a.start);
  let code = source;
  let previousStart = Number.POSITIVE_INFINITY;
  let fixed = 0;
  for (const candidate of selected) {
    // Never apply overlapping edits.
    if (candidate.end > previousStart) continue;
    code = code.slice(0, candidate.start) + candidate.replacement + code.slice(candidate.end);
    previousStart = candidate.start;
    fixed++;
  }
  return { code, fixed };
};

const lineIndentation = (source: string, offset: number): string => {
  const lineStart = source.lastIndexOf("\n", offset - 1) + 1;
  return /^[ \t]*/.exec(source.slice(lineStart, offset))?.[0] ?? "";
};

const endOfLine = (source: string): string => (source.includes("\r\n") ? "\r\n" : "\n");

// ---------------------------------------------------------------------------------------------
// Shared SFC & HTML tag parsing
// ---------------------------------------------------------------------------------------------

interface TextRange {
  start: number;
  end: number;
}

interface Attribute {
  name: string;
  start: number;
  end: number;
  valueStart: number;
  valueEnd: number;
  value: string | undefined;
  quote: string;
}

interface StartTag {
  name: string;
  start: number;
  end: number;
  selfClosing: boolean;
  attributes: Attribute[];
}

const isSpace = (character: string | undefined): boolean => character !== undefined && /\s/.test(character);

/**
 * Parses the start tag that begins at `start` (`<tag ...>` or `<tag ... />`): attribute values may
 * be quoted (and then contain `>`), unquoted or absent. Returns null for an unterminated tag.
 */
const parseStartTag = (source: string, start: number, nameLength: number): StartTag | null => {
  const name = source.slice(start + 1, start + 1 + nameLength);
  const attributes: Attribute[] = [];
  let index = start + 1 + nameLength;
  while (index < source.length) {
    while (isSpace(source[index])) index++;
    const character = source[index];
    if (character === undefined) return null;
    if (character === ">") return { name, start, end: index + 1, selfClosing: false, attributes };
    if (character === "/" && source[index + 1] === ">") {
      return { name, start, end: index + 2, selfClosing: true, attributes };
    }
    if (character === "/") {
      index++;
      continue;
    }
    const nameStart = index;
    while (
      index < source.length &&
      !isSpace(source[index]) &&
      !"\"'>=".includes(source[index]) &&
      !(source[index] === "/" && source[index + 1] === ">")
    ) {
      index++;
    }
    const attrName = source.slice(nameStart, index);
    if (attrName === "") return null;
    let lookahead = index;
    while (isSpace(source[lookahead])) lookahead++;
    if (source[lookahead] !== "=") {
      attributes.push({
        name: attrName,
        start: nameStart,
        end: index,
        valueStart: index,
        valueEnd: index,
        value: undefined,
        quote: "",
      });
      continue;
    }
    index = lookahead + 1;
    while (isSpace(source[index])) index++;
    const quote = source[index];
    if (quote === '"' || quote === "'") {
      const close = source.indexOf(quote, index + 1);
      if (close === -1) return null;
      attributes.push({
        name: attrName,
        start: nameStart,
        end: close + 1,
        valueStart: index + 1,
        valueEnd: close,
        value: source.slice(index + 1, close),
        quote,
      });
      index = close + 1;
    } else {
      const valueStart = index;
      while (index < source.length && !isSpace(source[index]) && source[index] !== ">") index++;
      attributes.push({
        name: attrName,
        start: nameStart,
        end: index,
        valueStart,
        valueEnd: index,
        value: source.slice(valueStart, index),
        quote: "",
      });
    }
  }
  return null;
};

interface SfcBlocks {
  hasSfcTags: boolean;
  scripts: TextRange[];
  templates: TextRange[];
  styles: TextRange[];
}

/** Finds top-level `<script>`, `<template>` and `<style>` inner ranges in a `.vue` SFC. */
const parseSfcBlocks = (source: string): SfcBlocks => {
  const scripts: TextRange[] = [];
  const templates: TextRange[] = [];
  const styles: TextRange[] = [];
  let hasSfcTags = false;
  let index = 0;

  while (index < source.length) {
    if (source.startsWith("<!--", index)) {
      const closeComment = source.indexOf("-->", index + 4);
      if (closeComment === -1) break;
      index = closeComment + 3;
      continue;
    }
    if (source[index] !== "<") {
      const nextAngle = source.indexOf("<", index + 1);
      if (nextAngle === -1) break;
      index = nextAngle;
      continue;
    }
    const openMatch = /^<(script|template|style)(?=[\s>/])/i.exec(source.slice(index));
    if (!openMatch) {
      index++;
      continue;
    }
    const tagKind = openMatch[1].toLowerCase() as "script" | "template" | "style";
    const startTag = parseStartTag(source, index, tagKind.length);
    if (!startTag) {
      index++;
      continue;
    }
    hasSfcTags = true;
    if (startTag.selfClosing) {
      index = startTag.end;
      continue;
    }

    if (tagKind === "template") {
      let depth = 1;
      let cursor = startTag.end;
      while (cursor < source.length && depth > 0) {
        if (source.startsWith("<!--", cursor)) {
          const close = source.indexOf("-->", cursor + 4);
          cursor = close === -1 ? source.length : close + 3;
          continue;
        }
        const next = source.indexOf("<", cursor);
        if (next === -1) {
          cursor = source.length;
          break;
        }
        if (/^<\/template\s*>/i.test(source.slice(next))) {
          const closeEnd = source.indexOf(">", next) + 1;
          depth--;
          if (depth === 0) {
            templates.push({ start: startTag.end, end: next });
            cursor = closeEnd;
            break;
          }
          cursor = closeEnd;
          continue;
        }
        const nestedMatch = /^<template(?=[\s>/])/i.exec(source.slice(next));
        if (nestedMatch) {
          const nested = parseStartTag(source, next, 8);
          if (nested) {
            if (!nested.selfClosing) depth++;
            cursor = nested.end;
            continue;
          }
        }
        cursor = next + 1;
      }
      index = cursor;
      continue;
    }

    const closePattern = new RegExp(`</${tagKind}\\s*>`, "ig");
    closePattern.lastIndex = startTag.end;
    const closeMatch = closePattern.exec(source);
    if (!closeMatch) {
      index = startTag.end;
      continue;
    }
    const range = { start: startTag.end, end: closeMatch.index };
    if (tagKind === "script") scripts.push(range);
    else styles.push(range);
    index = closeMatch.index + closeMatch[0].length;
  }

  return { hasSfcTags, scripts, templates, styles };
};

const getScriptRanges = (source: string): TextRange[] => {
  const sfc = parseSfcBlocks(source);
  if (sfc.scripts.length > 0) return sfc.scripts;
  return sfc.hasSfcTags ? [] : [{ start: 0, end: source.length }];
};

const getTemplateRanges = (source: string): TextRange[] => {
  const sfc = parseSfcBlocks(source);
  if (sfc.templates.length > 0) return sfc.templates;
  return sfc.hasSfcTags ? [] : [{ start: 0, end: source.length }];
};

/** Visits HTML start tags inside template ranges, skipping comments and tag attribute quotes. */
const collectTemplateStartTags = (source: string, tagNamePattern?: RegExp): StartTag[] => {
  const tags: StartTag[] = [];
  for (const range of getTemplateRanges(source)) {
    let index = range.start;
    while (index < range.end) {
      if (source.startsWith("<!--", index)) {
        const close = source.indexOf("-->", index + 4);
        index = close === -1 ? range.end : Math.min(range.end, close + 3);
        continue;
      }
      if (source[index] !== "<") {
        const next = source.indexOf("<", index + 1);
        if (next === -1 || next >= range.end) break;
        index = next;
        continue;
      }
      const match = /^<([A-Za-z][A-Za-z0-9:_-]*)(?=[\s/>])/.exec(source.slice(index, range.end));
      if (!match) {
        index++;
        continue;
      }
      const parsed = parseStartTag(source, index, match[1].length);
      if (!parsed || parsed.end > range.end) {
        index++;
        continue;
      }
      if (!tagNamePattern || tagNamePattern.test(parsed.name)) tags.push(parsed);
      index = parsed.end;
    }
  }
  return tags;
};

// ---------------------------------------------------------------------------------------------
// Shared JS/TS tokenizer and AST-light helpers
// ---------------------------------------------------------------------------------------------

type JsTokenKind = "ident" | "string" | "template" | "template_head" | "template_middle" | "template_tail" | "number" | "punct" | "regex";

interface JsToken {
  kind: JsTokenKind;
  value: string;
  start: number;
  end: number;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "default",
  "typeof",
  "void",
  "delete",
  "in",
  "instanceof",
  "new",
  "else",
  "do",
  "yield",
  "await",
  "of",
  "export",
]);

const REGEX_PRECEDING_PUNCT = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "!",
  "?",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "/",
  "%",
  "<",
  ">",
  "=>",
  "...",
  "&&",
  "||",
  "??",
  "==",
  "!=",
  "===",
  "!==",
  "<=",
  ">=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**",
  "&&=",
  "||=",
  "??=",
  "<<",
  ">>",
  ">>>",
]);

const MULTI_CHAR_PUNCTS = [
  "&&=",
  "||=",
  "??=",
  ">>>",
  "===",
  "!==",
  "...",
  "=>",
  "?.",
  "&&",
  "||",
  "??",
  "==",
  "!=",
  "<=",
  ">=",
  "++",
  "--",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**",
  "<<",
  ">>",
];

const isIdentStart = (code: number): boolean =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;

const isIdentPart = (code: number): boolean =>
  isIdentStart(code) || (code >= 48 && code <= 57);

const isDigit = (code: number): boolean => code >= 48 && code <= 57;

const tokenizeJsRange = (source: string, rangeStart: number, rangeEnd: number): JsToken[] => {
  const tokens: JsToken[] = [];
  // Tracks template literal nesting so `${ ... }` expressions tokenize properly.
  const templateBraceDepths: number[] = [];
  let braceDepth = 0;
  let index = rangeStart;

  const canStartRegex = (): boolean => {
    const prev = tokens[tokens.length - 1];
    if (!prev) return true;
    if (prev.kind === "punct") return REGEX_PRECEDING_PUNCT.has(prev.value);
    if (prev.kind === "ident") return REGEX_PRECEDING_KEYWORDS.has(prev.value);
    return false;
  };

  const scanTemplateSegment = (start: number, isHead: boolean): number => {
    let cursor = start + 1;
    while (cursor < rangeEnd) {
      const ch = source[cursor];
      if (ch === "\\") {
        cursor += 2;
        continue;
      }
      if (ch === "`") {
        cursor++;
        tokens.push({
          kind: isHead ? "template" : "template_tail",
          value: source.slice(start, cursor),
          start,
          end: cursor,
        });
        return cursor;
      }
      if (ch === "$" && source[cursor + 1] === "{") {
        cursor += 2;
        tokens.push({
          kind: isHead ? "template_head" : "template_middle",
          value: source.slice(start, cursor),
          start,
          end: cursor,
        });
        templateBraceDepths.push(braceDepth);
        braceDepth++;
        return cursor;
      }
      cursor++;
    }
    tokens.push({
      kind: isHead ? "template" : "template_tail",
      value: source.slice(start, rangeEnd),
      start,
      end: rangeEnd,
    });
    return rangeEnd;
  };

  while (index < rangeEnd) {
    const ch = source[index];
    const code = source.charCodeAt(index);

    if (isSpace(ch)) {
      index++;
      continue;
    }

    if (ch === "/" && source[index + 1] === "/") {
      const newline = source.indexOf("\n", index + 2);
      index = newline === -1 || newline >= rangeEnd ? rangeEnd : newline + 1;
      continue;
    }

    if (ch === "/" && source[index + 1] === "*") {
      const close = source.indexOf("*/", index + 2);
      index = close === -1 || close + 2 > rangeEnd ? rangeEnd : close + 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const start = index;
      index++;
      while (index < rangeEnd) {
        if (source[index] === "\\") {
          index += 2;
          continue;
        }
        if (source[index] === ch) {
          index++;
          break;
        }
        index++;
      }
      tokens.push({ kind: "string", value: source.slice(start, index), start, end: index });
      continue;
    }

    if (ch === "`") {
      index = scanTemplateSegment(index, true);
      continue;
    }

    if (ch === "/" && canStartRegex()) {
      const start = index;
      index++;
      let inClass = false;
      while (index < rangeEnd) {
        const cur = source[index];
        if (cur === "\\") {
          index += 2;
          continue;
        }
        if (cur === "[") inClass = true;
        else if (cur === "]" && inClass) inClass = false;
        else if (cur === "/" && !inClass) {
          index++;
          while (index < rangeEnd && /[a-zA-Z]/.test(source[index])) index++;
          break;
        } else if (cur === "\n" || cur === "\r") {
          break;
        }
        index++;
      }
      tokens.push({ kind: "regex", value: source.slice(start, index), start, end: index });
      continue;
    }

    if (isIdentStart(code)) {
      const start = index;
      index++;
      while (index < rangeEnd && isIdentPart(source.charCodeAt(index))) index++;
      tokens.push({ kind: "ident", value: source.slice(start, index), start, end: index });
      continue;
    }

    if (isDigit(code)) {
      const start = index;
      index++;
      while (index < rangeEnd && /[0-9a-fA-FxXoObBn._eE]/.test(source[index])) index++;
      tokens.push({ kind: "number", value: source.slice(start, index), start, end: index });
      continue;
    }

    if (ch === "{") {
      braceDepth++;
      tokens.push({ kind: "punct", value: "{", start: index, end: index + 1 });
      index++;
      continue;
    }

    if (ch === "}") {
      braceDepth--;
      if (templateBraceDepths.length > 0 && templateBraceDepths[templateBraceDepths.length - 1] === braceDepth) {
        templateBraceDepths.pop();
        index = scanTemplateSegment(index, false);
        continue;
      }
      tokens.push({ kind: "punct", value: "}", start: index, end: index + 1 });
      index++;
      continue;
    }

    let matchedPunct = "";
    for (const candidate of MULTI_CHAR_PUNCTS) {
      if (source.startsWith(candidate, index) && index + candidate.length <= rangeEnd) {
        matchedPunct = candidate;
        break;
      }
    }
    const punct = matchedPunct || ch;
    tokens.push({ kind: "punct", value: punct, start: index, end: index + punct.length });
    index += punct.length;
  }

  return tokens;
};

const OPEN_DELIMITERS = new Set(["(", "[", "{"]);
const CLOSE_TO_OPEN: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

/** Maps each `(`, `[`, `{` token index to its matching closing token index (and vice versa). */
const buildDelimiterPairs = (tokens: readonly JsToken[]): Map<number, number> => {
  const pairs = new Map<number, number>();
  const stack: Array<{ index: number; punct: string }> = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind !== "punct") continue;
    if (OPEN_DELIMITERS.has(token.value)) {
      stack.push({ index: i, punct: token.value });
      continue;
    }
    const expected = CLOSE_TO_OPEN[token.value];
    if (!expected) continue;
    for (let s = stack.length - 1; s >= 0; s--) {
      if (stack[s].punct === expected) {
        const open = stack[s].index;
        stack.length = s;
        pairs.set(open, i);
        pairs.set(i, open);
        break;
      }
    }
  }
  return pairs;
};

/** Splits token index range `(startTok, endTok)` (exclusive) on top-level commas. */
const splitTokenArgs = (
  tokens: readonly JsToken[],
  pairs: ReadonlyMap<number, number>,
  openParenIndex: number,
  closeParenIndex: number,
): Array<{ startToken: number; endToken: number }> => {
  const args: Array<{ startToken: number; endToken: number }> = [];
  let cursor = openParenIndex + 1;
  let argStart = cursor;
  while (cursor < closeParenIndex) {
    const token = tokens[cursor];
    if (token.kind === "punct" && OPEN_DELIMITERS.has(token.value)) {
      const close = pairs.get(cursor);
      cursor = close !== undefined && close < closeParenIndex ? close + 1 : cursor + 1;
      continue;
    }
    if (token.kind === "punct" && token.value === ",") {
      args.push({ startToken: argStart, endToken: cursor });
      argStart = cursor + 1;
    }
    cursor++;
  }
  if (argStart < closeParenIndex) args.push({ startToken: argStart, endToken: closeParenIndex });
  return args;
};

/** Walks backward from a `.` or `?.` token to the start token of the `CallExpression` receiver chain. */
const findReceiverStartToken = (
  tokens: readonly JsToken[],
  pairs: ReadonlyMap<number, number>,
  dotIndex: number,
): number | null => {
  let cursor = dotIndex - 1;
  while (cursor >= 0) {
    const token = tokens[cursor];
    if (token.kind === "ident") {
      if (cursor > 0 && tokens[cursor - 1].kind === "ident" && tokens[cursor - 1].value === "new") {
        return cursor - 1;
      }
      if (cursor > 0 && tokens[cursor - 1].kind === "punct" && (tokens[cursor - 1].value === "." || tokens[cursor - 1].value === "?.")) {
        cursor -= 2;
        continue;
      }
      return cursor;
    }
    if (token.kind === "punct" && (token.value === ")" || token.value === "]")) {
      const open = pairs.get(cursor);
      if (open === undefined) return null;
      if (open > 0 && (tokens[open - 1].kind === "ident" || (tokens[open - 1].kind === "punct" && (tokens[open - 1].value === ")" || tokens[open - 1].value === "]")))) {
        cursor = open - 1;
        continue;
      }
      if (open > 0 && tokens[open - 1].kind === "punct" && (tokens[open - 1].value === "." || tokens[open - 1].value === "?.")) {
        cursor = open - 2;
        continue;
      }
      return open;
    }
    return null;
  }
  return null;
};

const hasCommentBetween = (source: string, start: number, end: number): boolean =>
  /\/\/|\/\*/.test(source.slice(start, end));

const unquoteLiteralToken = (token: JsToken): string | null => {
  if (token.kind === "string" && token.value.length >= 2) {
    return token.value.slice(1, -1);
  }
  if (token.kind === "template" && token.value.length >= 2) {
    return token.value.slice(1, -1);
  }
  return null;
};

/**
 * Inserts `"key: value"` entries into an existing `{ ... }` object literal represented by tokens
 * `[openBraceToken, closeBraceToken]`. Returns the replacement for the `{ ... }` slice, or null if
 * any property in `entries` is already present or if the object contains a spread/computed key.
 */
const insertIntoObjectLiteral = (
  source: string,
  tokens: readonly JsToken[],
  pairs: ReadonlyMap<number, number>,
  openBraceToken: number,
  closeBraceToken: number,
  entries: readonly { key: string; value: string }[],
): string | null => {
  const existingKeys = new Set<string>();
  const propRanges: Array<{ startToken: number; endToken: number }> = [];
  let cursor = openBraceToken + 1;
  let propStart = cursor;
  while (cursor < closeBraceToken) {
    const token = tokens[cursor];
    if (token.kind === "punct" && OPEN_DELIMITERS.has(token.value)) {
      const close = pairs.get(cursor);
      cursor = close !== undefined && close < closeBraceToken ? close + 1 : cursor + 1;
      continue;
    }
    if (token.kind === "punct" && token.value === ",") {
      if (propStart < cursor) propRanges.push({ startToken: propStart, endToken: cursor });
      propStart = cursor + 1;
    }
    cursor++;
  }
  if (propStart < closeBraceToken) propRanges.push({ startToken: propStart, endToken: closeBraceToken });

  for (const prop of propRanges) {
    const first = tokens[prop.startToken];
    if (!first) continue;
    if (first.kind === "punct" && (first.value === "..." || first.value === "[")) return null;
    if (first.kind === "ident") existingKeys.add(first.value);
    else if (first.kind === "string") existingKeys.add(first.value.slice(1, -1));
  }

  const missing = entries.filter((entry) => !existingKeys.has(entry.key));
  if (missing.length === 0) return null;

  const formatted = missing.map((entry) => `${entry.key}: ${entry.value}`);
  const openPos = tokens[openBraceToken].start;
  const closePos = tokens[closeBraceToken].start;
  const objectSlice = source.slice(openPos, closePos + 1);

  if (propRanges.length === 0) {
    return `{ ${formatted.join(", ")} }`;
  }

  const eol = endOfLine(source);
  const isMultiline = objectSlice.includes("\n");
  const lastProp = propRanges[propRanges.length - 1];
  const lastTokenEnd = tokens[lastProp.endToken - 1].end;
  const afterLastToken = source.slice(lastTokenEnd, closePos);
  const commaOffset = afterLastToken.indexOf(",");
  const hasTrailingComma = commaOffset !== -1;

  if (!isMultiline) {
    const insertText = hasTrailingComma
      ? ` ${formatted.join(", ")},`
      : `, ${formatted.join(", ")}`;
    const insertAt = hasTrailingComma ? lastTokenEnd + commaOffset + 1 - openPos : lastTokenEnd - openPos;
    return `${objectSlice.slice(0, insertAt)}${insertText}${objectSlice.slice(insertAt)}`;
  }

  const propIndent = lineIndentation(source, tokens[lastProp.startToken].start);
  const insertAt = hasTrailingComma ? lastTokenEnd + commaOffset + 1 - openPos : lastTokenEnd - openPos;
  const prefixComma = hasTrailingComma ? "" : ",";
  const inserted = hasTrailingComma
    ? formatted.map((line) => `${eol}${propIndent}${line},`).join("")
    : `${prefixComma}${formatted.map((line) => `${eol}${propIndent}${line}`).join("")}`;
  return `${objectSlice.slice(0, insertAt)}${inserted}${objectSlice.slice(insertAt)}`;
};

/**
 * Computes `[start, end)` for deleting a standalone statement/declaration at `[stmtStart, stmtEnd)`
 * (extending over optional `;`, horizontal whitespace, trailing `//...` comment, and the line's
 * newline when the statement is the only code on its line(s)).
 */
const expandStandaloneStatementRemoval = (source: string, stmtStart: number, stmtEnd: number): TextRange => {
  let end = stmtEnd;
  while (end < source.length && (source[end] === " " || source[end] === "\t")) end++;
  if (source[end] === ";") end++;

  const lineStart = source.lastIndexOf("\n", stmtStart - 1) + 1;
  const rawLineEnd = source.indexOf("\n", end);
  const lineEnd = rawLineEnd === -1 ? source.length : rawLineEnd;
  const before = source.slice(lineStart, stmtStart);
  const after = source.slice(end, lineEnd).replace(/\r$/, "");

  if (/^[ \t]*$/.test(before) && /^[ \t]*(?:\/\/[^\r\n]*)?$/.test(after)) {
    if (rawLineEnd !== -1) return { start: lineStart, end: rawLineEnd + 1 };
    return { start: lineStart, end: source.length };
  }

  // Inline with other statements on the same line: consume trailing spaces after `;`.
  while (end < source.length && (source[end] === " " || source[end] === "\t")) end++;
  return { start: stmtStart, end };
};

/** Whether the `:` at `colon` ends a `case x:` / `default:` label (not a ternary, object key or type). */
const endsSwitchLabel = (tokens: readonly JsToken[], pairs: ReadonlyMap<number, number>, colon: number): boolean => {
  let ternaries = 0;
  let isLabel: boolean | null = null;
  for (let index = colon - 1; index >= 0; index--) {
    const { kind, value } = tokens[index];
    if (kind === "punct" && (value === ")" || value === "]" || value === "}")) {
      const open = pairs.get(index);
      if (open === undefined) return false;
      index = open;
    } else if (kind === "punct" && value === "{") {
      // Only the body of `switch (…) {` holds labels.
      const open = tokens[index - 1]?.value === ")" ? pairs.get(index - 1) : undefined;
      return isLabel === true && open !== undefined && tokens[open - 1]?.kind === "ident" && tokens[open - 1].value === "switch";
    } else if (kind === "punct" && (value === "(" || value === "[")) {
      return false;
    } else if (isLabel === null) {
      if (kind === "punct" && value === "?") {
        if (ternaries === 0) return false;
        ternaries--;
      } else if (kind === "punct" && value === ":") ternaries++;
      else if (kind === "punct" && value === ";") return false;
      else if (kind === "ident" && (value === "case" || value === "default") && tokens[index - 1]?.value !== ".") {
        if (ternaries !== 0) return false;
        isLabel = true;
      }
    }
  }
  return false;
};

/** Checks whether the tokens immediately before `startToken` forbid deleting a standalone statement. */
const isStandaloneStatementStart = (
  source: string,
  tokens: readonly JsToken[],
  pairs: ReadonlyMap<number, number>,
  startToken: number,
): boolean => {
  if (startToken === 0) return true;
  const prev = tokens[startToken - 1];
  const sameLine = !source.slice(prev.end, tokens[startToken].start).includes("\n");
  if (prev.kind === "punct") {
    if (prev.value === ";" || prev.value === "{" || prev.value === "}") return true;
    if (prev.value === ":") return endsSwitchLabel(tokens, pairs, startToken - 1);
    if (prev.value === ")" && !sameLine) {
      const open = pairs.get(startToken - 1);
      const header = open !== undefined && open > 0 ? tokens[open - 1] : undefined;
      if (header?.kind === "ident" && (header.value === "if" || header.value === "for" || header.value === "while" || header.value === "with")) {
        return false;
      }
      return true;
    }
    return false;
  }
  if (prev.kind === "ident") {
    if (prev.value === "else" || prev.value === "do" || prev.value === "return" || prev.value === "throw" || prev.value === "await" || prev.value === "void" || prev.value === "yield" || prev.value === "case") {
      return false;
    }
    return !sameLine;
  }
  return !sameLine;
};

/**
 * Analyses `{ ... }` blocks in a token stream to know, for every token index, whether its nearest
 * enclosing function is `async`.
 */
const computeAsyncFunctionState = (
  tokens: readonly JsToken[],
  pairs: ReadonlyMap<number, number>,
): boolean[] => {
  const insideAsync = Array.from<boolean>({ length: tokens.length }).fill(false);
  const braceStack: Array<{ closeIndex: number; isFunction: boolean; isAsync: boolean }> = [];

  const classifyBrace = (braceIndex: number): { isFunction: boolean; isAsync: boolean } => {
    const prev = braceIndex > 0 ? tokens[braceIndex - 1] : undefined;
    if (!prev) return { isFunction: false, isAsync: false };

    // Arrow function: `(params) => {` or `x => {`
    if (prev.kind === "punct" && prev.value === "=>") {
      const beforeArrow = braceIndex - 2;
      if (beforeArrow >= 0 && tokens[beforeArrow].kind === "punct" && tokens[beforeArrow].value === ")") {
        const openParen = pairs.get(beforeArrow);
        if (openParen !== undefined && openParen > 0) {
          const maybeAsync = tokens[openParen - 1];
          return { isFunction: true, isAsync: maybeAsync.kind === "ident" && maybeAsync.value === "async" };
        }
      } else if (beforeArrow >= 0 && tokens[beforeArrow].kind === "ident") {
        const maybeAsync = beforeArrow > 0 ? tokens[beforeArrow - 1] : undefined;
        return { isFunction: true, isAsync: Boolean(maybeAsync?.kind === "ident" && maybeAsync.value === "async") };
      }
      return { isFunction: true, isAsync: false };
    }

    // Walk back over optional `: ReturnType` annotation to reach `)` of function/method params.
    let parenClose = braceIndex - 1;
    while (parenClose > 0 && !(tokens[parenClose].kind === "punct" && tokens[parenClose].value === ")")) {
      const tok = tokens[parenClose];
      if (tok.kind === "punct" && (tok.value === ";" || tok.value === "{" || tok.value === "}" || tok.value === "=")) {
        return { isFunction: false, isAsync: false };
      }
      parenClose--;
    }
    if (parenClose <= 0 || tokens[parenClose].value !== ")") return { isFunction: false, isAsync: false };
    const parenOpen = pairs.get(parenClose);
    if (parenOpen === undefined || parenOpen === 0) return { isFunction: false, isAsync: false };

    // Skip optional `<T>` generic parameters before `(`.
    let nameIndex = parenOpen - 1;
    if (tokens[nameIndex]?.kind === "punct" && tokens[nameIndex].value === ">") {
      while (nameIndex > 0 && !(tokens[nameIndex].kind === "punct" && tokens[nameIndex].value === "<")) nameIndex--;
      nameIndex--;
    }
    if (nameIndex < 0) return { isFunction: false, isAsync: false };

    // `function` or `function name(...) {` or `async function* name(...) {`
    let cursor = nameIndex;
    if (tokens[cursor]?.kind === "ident" && tokens[cursor].value !== "function") {
      cursor--;
    }
    if (tokens[cursor]?.kind === "punct" && tokens[cursor].value === "*") {
      cursor--;
    }
    if (tokens[cursor]?.kind === "ident" && tokens[cursor].value === "function") {
      const maybeAsync = cursor > 0 ? tokens[cursor - 1] : undefined;
      return { isFunction: true, isAsync: Boolean(maybeAsync?.kind === "ident" && maybeAsync.value === "async") };
    }

    // Method shorthand: `async foo(...) {` or `foo(...) {` (not `if`/`for`/`while`/`switch`/`catch`/`with`).
    const methodToken = tokens[nameIndex];
    if (
      methodToken?.kind === "ident" &&
      !["if", "for", "while", "switch", "catch", "with"].includes(methodToken.value)
    ) {
      let mod = nameIndex - 1;
      let hasAsync = false;
      while (
        mod >= 0 &&
        ((tokens[mod].kind === "ident" &&
          ["async", "static", "public", "private", "protected", "override", "readonly", "get", "set"].includes(tokens[mod].value)) ||
          (tokens[mod].kind === "punct" && tokens[mod].value === "*"))
      ) {
        if (tokens[mod].kind === "ident" && tokens[mod].value === "async") hasAsync = true;
        mod--;
      }
      const beforeMethod = mod >= 0 ? tokens[mod] : undefined;
      const validBoundary =
        !beforeMethod ||
        (beforeMethod.kind === "punct" && ["{", "}", ";", ","].includes(beforeMethod.value));
      if (validBoundary) {
        return { isFunction: true, isAsync: hasAsync };
      }
    }

    return { isFunction: false, isAsync: false };
  };

  for (let i = 0; i < tokens.length; i++) {
    while (braceStack.length > 0 && i > braceStack[braceStack.length - 1].closeIndex) {
      braceStack.pop();
    }
    let currentAsync = false;
    for (let s = braceStack.length - 1; s >= 0; s--) {
      if (braceStack[s].isFunction) {
        currentAsync = braceStack[s].isAsync;
        break;
      }
    }
    insideAsync[i] = currentAsync;

    if (tokens[i].kind === "punct" && tokens[i].value === "{") {
      const closeIndex = pairs.get(i);
      if (closeIndex !== undefined) {
        const classified = classifyBrace(i);
        braceStack.push({ closeIndex, ...classified });
      }
    }
  }

  return insideAsync;
};

// ---------------------------------------------------------------------------------------------
// 1. vue-doctor/bundle-size/no-full-lodash-import
// ---------------------------------------------------------------------------------------------

const LODASH_IMPORT_PATTERN = /\bimport\b((?:(?!\bimport\b)[\w$\s,*{}])*?)\bfrom\s*(["'])lodash\2(?:[ \t]*;)?/g;
const LODASH_SPECIFIER_PATTERN = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/;
const LODASH_METHOD_NAME_PATTERN = /^[a-z][A-Za-z0-9]*$/;
const LODASH_UNSAFE_METHODS = new Set(["chain", "mixin", "runInContext", "noConflict", "default"]);

const rewriteLodashImport = (
  source: string,
  start: number,
  clause: string,
  quote: string,
  hasSemicolon: boolean,
): string | null => {
  const named = /^\{([^{}]*)\}$/.exec(clause.trim());
  if (!named) return null;
  const specifiers = named[1]
    .split(",")
    .map((specifier) => specifier.trim())
    .filter(Boolean);
  if (specifiers.length === 0) return null;
  const imports: string[] = [];
  for (const specifier of specifiers) {
    const match = LODASH_SPECIFIER_PATTERN.exec(specifier);
    if (!match) return null;
    const [, imported, local = imported] = match;
    if (!LODASH_METHOD_NAME_PATTERN.test(imported) || LODASH_UNSAFE_METHODS.has(imported)) return null;
    imports.push(`import ${local} from ${quote}lodash/${imported}.js${quote}${hasSemicolon ? ";" : ""}`);
  }
  return imports.join(endOfLine(source) + lineIndentation(source, start));
};

export const fixFullLodashImport = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const match of source.matchAll(LODASH_IMPORT_PATTERN)) {
    const start = match.index;
    const [text, clause, quote] = match;
    candidates.push({
      start,
      end: start + text.length,
      replacement: rewriteLodashImport(source, start, clause, quote, text.trimEnd().endsWith(";")),
    });
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 2. vue/no-template-target-blank
// ---------------------------------------------------------------------------------------------

const ANCHOR_START_PATTERN = /<a(?=[\s/>])/g;
const DYNAMIC_REL_PATTERN = /^(?:(?::|v-bind:|\.)(?:rel(?:\.|$)|\[)|v-bind$)/i;
const REQUIRED_REL_TOKENS = ["noopener", "noreferrer"] as const;

const rewriteAnchorTag = (source: string, tag: StartTag): string | null => {
  const { attributes } = tag;
  if (attributes.some((attribute) => DYNAMIC_REL_PATTERN.test(attribute.name))) return null;
  const targets = attributes.filter((attribute) => attribute.name.toLowerCase() === "target");
  if (targets.length !== 1 || targets[0].value !== "_blank") return null;
  const rels = attributes.filter((attribute) => attribute.name.toLowerCase() === "rel");
  if (rels.length > 1) return null;

  const tagText = source.slice(tag.start, tag.end);
  const relative = (offset: number): number => offset - tag.start;
  if (rels.length === 0) {
    const insertAt = relative(targets[0].end);
    return `${tagText.slice(0, insertAt)} rel="noopener noreferrer"${tagText.slice(insertAt)}`;
  }

  const [rel] = rels;
  const value = rel.value ?? "";
  const tokens = value.toLowerCase().split(" ");
  const missing = REQUIRED_REL_TOKENS.filter((token) => !tokens.includes(token));
  if (missing.length === 0) return null;
  const quote = rel.quote || '"';
  const newValue = [value.trimEnd(), ...missing].filter(Boolean).join(" ");
  return `${tagText.slice(0, relative(rel.start))}${rel.name}=${quote}${newValue}${quote}${tagText.slice(relative(rel.end))}`;
};

export const fixTemplateTargetBlank = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const match of source.matchAll(ANCHOR_START_PATTERN)) {
    const tag = parseStartTag(source, match.index, 1);
    if (!tag) continue;
    candidates.push({ start: tag.start, end: tag.end, replacement: rewriteAnchorTag(source, tag) });
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 3. vue-doctor/performance/client-passive-event-listeners
// ---------------------------------------------------------------------------------------------

export const fixClientPassiveEventListeners = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const range of getScriptRanges(source)) {
    const tokens = tokenizeJsRange(source, range.start, range.end);
    const pairs = buildDelimiterPairs(tokens);
    for (let i = 0; i < tokens.length - 3; i++) {
      const dot = tokens[i];
      const prop = tokens[i + 1];
      const open = tokens[i + 2];
      if (
        dot.kind !== "punct" ||
        (dot.value !== "." && dot.value !== "?.") ||
        prop.kind !== "ident" ||
        prop.value !== "addEventListener" ||
        open.kind !== "punct" ||
        open.value !== "("
      ) {
        continue;
      }
      const close = pairs.get(i + 2);
      const callStartTok = findReceiverStartToken(tokens, pairs, i);
      if (close === undefined || callStartTok === null) continue;
      const args = splitTokenArgs(tokens, pairs, i + 2, close);
      if (args.length < 2 || args.length > 3) continue;

      // First argument must be a scroll-blocking event string literal.
      if (args[0].endToken - args[0].startToken !== 1) continue;
      const eventName = unquoteLiteralToken(tokens[args[0].startToken]);
      if (!eventName || !PASSIVE_EVENT_NAMES.has(eventName)) continue;

      const callStart = tokens[callStartTok].start;
      const callEnd = tokens[close].end;
      let replacement: string | null = null;

      if (args.length === 2) {
        const arg1End = tokens[args[1].endToken - 1].end;
        const afterArg1 = source.slice(arg1End, tokens[close].start);
        const commaIndex = afterArg1.indexOf(",");
        if (commaIndex !== -1) {
          const insertPos = arg1End + commaIndex + 1 - callStart;
          const callText = source.slice(callStart, callEnd);
          replacement = `${callText.slice(0, insertPos)} { passive: true }${callText.slice(insertPos)}`;
        } else {
          const insertPos = arg1End - callStart;
          const callText = source.slice(callStart, callEnd);
          replacement = `${callText.slice(0, insertPos)}, { passive: true }${callText.slice(insertPos)}`;
        }
      } else {
        const arg2StartTok = args[2].startToken;
        const arg2EndTok = args[2].endToken;
        if (arg2EndTok - arg2StartTok === 1 && tokens[arg2StartTok].kind === "ident") {
          const optIdent = tokens[arg2StartTok].value;
          if (optIdent === "false" || optIdent === "true") {
            const optText = optIdent === "true" ? "{ capture: true, passive: true }" : "{ passive: true }";
            const relStart = tokens[arg2StartTok].start - callStart;
            const relEnd = tokens[arg2StartTok].end - callStart;
            const callText = source.slice(callStart, callEnd);
            replacement = `${callText.slice(0, relStart)}${optText}${callText.slice(relEnd)}`;
          }
        } else if (
          tokens[arg2StartTok].kind === "punct" &&
          tokens[arg2StartTok].value === "{" &&
          pairs.get(arg2StartTok) === arg2EndTok - 1
        ) {
          const updatedObject = insertIntoObjectLiteral(source, tokens, pairs, arg2StartTok, arg2EndTok - 1, [
            { key: "passive", value: "true" },
          ]);
          if (updatedObject !== null) {
            const relStart = tokens[arg2StartTok].start - callStart;
            const relEnd = tokens[arg2EndTok - 1].end - callStart;
            const callText = source.slice(callStart, callEnd);
            replacement = `${callText.slice(0, relStart)}${updatedObject}${callText.slice(relEnd)}`;
          }
        }
      }

      candidates.push({ start: callStart, end: callEnd, replacement });
    }
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 4. vue-doctor/nuxt/nuxt-no-a-element
// ---------------------------------------------------------------------------------------------

const DYNAMIC_HREF_OR_UNSAFE_ATTR = /^(?:(?::|v-bind:|\.)(?:href|target|download)(?:\.|$)|(?::|v-bind:)?\[|v-bind$|external$|download$)/i;

const findMatchingCloseAnchor = (source: string, searchFrom: number, limit: number): TextRange | null => {
  let depth = 1;
  let index = searchFrom;
  while (index < limit) {
    if (source.startsWith("<!--", index)) {
      const close = source.indexOf("-->", index + 4);
      index = close === -1 ? limit : Math.min(limit, close + 3);
      continue;
    }
    const next = source.indexOf("<", index);
    if (next === -1 || next >= limit) return null;
    if (/^<\/a\s*>/i.test(source.slice(next, limit))) {
      const closeEnd = source.indexOf(">", next) + 1;
      depth--;
      if (depth === 0) return { start: next, end: closeEnd };
      index = closeEnd;
      continue;
    }
    if (/^<a(?=[\s/>])/i.test(source.slice(next, limit))) {
      const nested = parseStartTag(source, next, 1);
      if (nested) {
        if (!nested.selfClosing) depth++;
        index = nested.end;
        continue;
      }
    }
    index = next + 1;
  }
  return null;
};

export const fixNuxtNoAElement = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const range of getTemplateRanges(source)) {
    let index = range.start;
    while (index < range.end) {
      if (source.startsWith("<!--", index)) {
        const close = source.indexOf("-->", index + 4);
        index = close === -1 ? range.end : Math.min(range.end, close + 3);
        continue;
      }
      if (source[index] !== "<") {
        const next = source.indexOf("<", index + 1);
        if (next === -1 || next >= range.end) break;
        index = next;
        continue;
      }
      if (!/^<a(?=[\s/>])/.test(source.slice(index, range.end))) {
        index++;
        continue;
      }
      const tag = parseStartTag(source, index, 1);
      if (!tag || tag.end > range.end) {
        index++;
        continue;
      }

      const closeTag = tag.selfClosing ? null : findMatchingCloseAnchor(source, tag.end, range.end);
      if (!tag.selfClosing && !closeTag) {
        index = tag.end;
        continue;
      }

      const end = closeTag ? closeTag.end : tag.end;
      const { attributes } = tag;
      const hasUnsafeAttr = attributes.some((attribute) => {
        if (DYNAMIC_HREF_OR_UNSAFE_ATTR.test(attribute.name)) return true;
        const lower = attribute.name.toLowerCase();
        if (lower === "target" && attribute.value === "_blank") return true;
        if (lower === "rel" && attribute.value?.toLowerCase().split(/\s+/).includes("external")) return true;
        return false;
      });
      const hrefs = attributes.filter((attribute) => attribute.name.toLowerCase() === "href");
      let replacement: string | null = null;
      if (!hasUnsafeAttr && hrefs.length === 1 && hrefs[0].quote !== "") {
        const href = hrefs[0];
        const pathValue = href.value ?? "";
        if (pathValue.startsWith("/") && !pathValue.startsWith("//")) {
          const startTagText = source.slice(tag.start, tag.end);
          const relHrefStart = href.start - tag.start;
          const rewrittenStartTag = `<NuxtLink${startTagText.slice(2, relHrefStart)}to${startTagText.slice(relHrefStart + href.name.length)}`;
          replacement = closeTag
            ? `${rewrittenStartTag}${source.slice(tag.end, closeTag.start)}</NuxtLink>`
            : rewrittenStartTag;
        }
      }

      candidates.push({ start: tag.start, end, replacement });
      index = tag.end;
    }
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 5. vue-doctor/nuxt/nuxt-no-head-import
// ---------------------------------------------------------------------------------------------

const REDUNDANT_HEAD_MODULES = new Set(["@unhead/vue", "@vueuse/head", "#imports"]);
const AUTO_IMPORTED_HEAD_COMPOSABLES = new Set(["useHead", "useSeoMeta"]);

export const fixNuxtNoHeadImport = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const range of getScriptRanges(source)) {
    const tokens = tokenizeJsRange(source, range.start, range.end);
    const pairs = buildDelimiterPairs(tokens);
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].kind !== "ident" || tokens[i].value !== "import") continue;
      // Only match statement-level `import { ... } from "..."`.
      if (i > 0 && tokens[i - 1].kind === "punct" && (tokens[i - 1].value === "." || tokens[i - 1].value === "?.")) {
        continue;
      }
      const openBrace = tokens[i + 1];
      if (!openBrace || openBrace.kind !== "punct" || openBrace.value !== "{") continue;
      const closeBrace = pairs.get(i + 1);
      if (closeBrace === undefined) continue;
      const fromTok = tokens[closeBrace + 1];
      const modTok = tokens[closeBrace + 2];
      if (
        !fromTok ||
        fromTok.kind !== "ident" ||
        fromTok.value !== "from" ||
        !modTok ||
        modTok.kind !== "string"
      ) {
        continue;
      }
      const moduleName = modTok.value.slice(1, -1);
      if (!REDUNDANT_HEAD_MODULES.has(moduleName)) continue;

      // Inspect every specifier inside `{ ... }`: must only be bare `useHead` / `useSeoMeta`.
      const specifierTokens = tokens.slice(i + 2, closeBrace);
      const specs: string[] = [];
      let validSpecs = specifierTokens.length > 0 && !hasCommentBetween(source, openBrace.start, tokens[closeBrace].end);
      if (validSpecs) {
        let cursor = 0;
        while (cursor < specifierTokens.length) {
          const tok = specifierTokens[cursor];
          if (tok.kind !== "ident" || !AUTO_IMPORTED_HEAD_COMPOSABLES.has(tok.value)) {
            validSpecs = false;
            break;
          }
          specs.push(tok.value);
          cursor++;
          if (cursor < specifierTokens.length) {
            if (specifierTokens[cursor].kind === "punct" && specifierTokens[cursor].value === ",") {
              cursor++;
            } else {
              validSpecs = false;
              break;
            }
          }
        }
      }

      const stmtEnd =
        tokens[closeBrace + 3]?.kind === "punct" && tokens[closeBrace + 3].value === ";"
          ? tokens[closeBrace + 3].end
          : modTok.end;
      if (!validSpecs || specs.length === 0) {
        candidates.push({ start: tokens[i].start, end: stmtEnd, replacement: null });
        continue;
      }
      const removal = expandStandaloneStatementRemoval(source, tokens[i].start, stmtEnd);
      candidates.push({ start: removal.start, end: removal.end, replacement: "" });
    }
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 6. vue-doctor/server/secure-cookie-flags
// ---------------------------------------------------------------------------------------------

const REQUIRED_COOKIE_FLAGS = [
  { key: "httpOnly", value: "true" },
  { key: "secure", value: "true" },
  { key: "sameSite", value: '"lax"' },
] as const;

export const fixSecureCookieFlags = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const range of getScriptRanges(source)) {
    const tokens = tokenizeJsRange(source, range.start, range.end);
    const pairs = buildDelimiterPairs(tokens);
    for (let i = 0; i < tokens.length - 1; i++) {
      const callee = tokens[i];
      const open = tokens[i + 1];
      if (callee.kind !== "ident" || callee.value !== "setCookie" || open.kind !== "punct" || open.value !== "(") {
        continue;
      }
      const close = pairs.get(i + 1);
      if (close === undefined) continue;
      let callStartTok = i;
      if (i > 0 && tokens[i - 1].kind === "punct" && (tokens[i - 1].value === "." || tokens[i - 1].value === "?.")) {
        callStartTok = findReceiverStartToken(tokens, pairs, i - 1) ?? i;
      }
      const callStart = tokens[callStartTok].start;
      const callEnd = tokens[close].end;
      const args = splitTokenArgs(tokens, pairs, i + 1, close);
      let replacement: string | null = null;

      if (args.length === 3) {
        const arg2End = tokens[args[2].endToken - 1].end;
        const afterArg2 = source.slice(arg2End, tokens[close].start);
        const commaOffset = afterArg2.indexOf(",");
        const defaultOptions = '{ httpOnly: true, secure: true, sameSite: "lax" }';
        const callText = source.slice(callStart, callEnd);
        if (commaOffset !== -1) {
          const insertPos = arg2End + commaOffset + 1 - callStart;
          replacement = `${callText.slice(0, insertPos)} ${defaultOptions}${callText.slice(insertPos)}`;
        } else {
          const insertPos = arg2End - callStart;
          replacement = `${callText.slice(0, insertPos)}, ${defaultOptions}${callText.slice(insertPos)}`;
        }
      } else if (args.length === 4) {
        const optStartTok = args[3].startToken;
        const optEndTok = args[3].endToken;
        if (
          tokens[optStartTok]?.kind === "punct" &&
          tokens[optStartTok].value === "{" &&
          pairs.get(optStartTok) === optEndTok - 1
        ) {
          const updatedObject = insertIntoObjectLiteral(
            source,
            tokens,
            pairs,
            optStartTok,
            optEndTok - 1,
            REQUIRED_COOKIE_FLAGS,
          );
          if (updatedObject !== null) {
            const relStart = tokens[optStartTok].start - callStart;
            const relEnd = tokens[optEndTok - 1].end - callStart;
            const callText = source.slice(callStart, callEnd);
            replacement = `${callText.slice(0, relStart)}${updatedObject}${callText.slice(relEnd)}`;
          }
        }
      }

      candidates.push({ start: callStart, end: callEnd, replacement });
    }
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 7. vue/no-unused-vars
// ---------------------------------------------------------------------------------------------

const UNUSED_VAR_ATTR_PATTERN = /^(?:v-for|v-slot(?::.*)?|#.*|slot-scope)$/;

/** Extracts binding identifier spans inside a `v-for` LHS or `v-slot` parameter pattern. */
const collectPatternBindings = (
  source: string,
  patternStart: number,
  patternEnd: number,
  isVFor: boolean,
): Candidate[] => {
  const candidates: Candidate[] = [];
  let effectiveEnd = patternEnd;

  if (isVFor) {
    // Split on top-level ` in ` or ` of ` outside delimiters and quotes.
    let depth = 0;
    let quote: string | null = null;
    for (let index = patternStart; index < patternEnd; index++) {
      const ch = source[index];
      if (quote) {
        if (ch === "\\") index++;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        quote = ch;
        continue;
      }
      if ("({[".includes(ch)) depth++;
      else if (")}]".includes(ch)) depth = Math.max(0, depth - 1);
      else if (depth === 0 && isSpace(ch)) {
        const rest = source.slice(index, patternEnd);
        const sep = /^\s+(?:in|of)\s+/.exec(rest);
        if (sep) {
          effectiveEnd = index;
          break;
        }
      }
    }
    if (effectiveEnd === patternEnd) return candidates;
  }

  const tokens = tokenizeJsRange(source, patternStart, effectiveEnd);
  const pairs = buildDelimiterPairs(tokens);

  const scanBinding = (from: number, to: number, inObjectPattern: boolean): void => {
    let cursor = from;
    while (cursor < to) {
      const token = tokens[cursor];
      if (token.kind === "punct") {
        if (token.value === "{" || token.value === "[") {
          const close = pairs.get(cursor);
          if (close !== undefined && close < to) {
            scanBinding(cursor + 1, close, token.value === "{");
            cursor = close + 1;
            continue;
          }
        }
        if (token.value === "=") {
          // Skip default value expression until top-level `,` or end.
          cursor++;
          while (cursor < to) {
            const cur = tokens[cursor];
            if (cur.kind === "punct" && OPEN_DELIMITERS.has(cur.value)) {
              const close = pairs.get(cursor);
              cursor = close !== undefined && close < to ? close + 1 : cursor + 1;
              continue;
            }
            if (cur.kind === "punct" && cur.value === ",") break;
            cursor++;
          }
          continue;
        }
        cursor++;
        continue;
      }

      if (token.kind === "ident") {
        if (inObjectPattern) {
          const next = cursor + 1 < to ? tokens[cursor + 1] : undefined;
          if (next?.kind === "punct" && next.value === ":") {
            // `key: bindingTarget` — skip `key` and `:`.
            cursor += 2;
            continue;
          }
        }
        candidates.push({
          start: token.start,
          end: token.end,
          replacement: token.value.startsWith("_") ? null : `_${token.value}`,
        });
      }
      cursor++;
    }
  };

  scanBinding(0, tokens.length, false);
  return candidates;
};

export const fixVueUnusedVars = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const tag of collectTemplateStartTags(source)) {
    for (const attribute of tag.attributes) {
      if (attribute.quote === "" || !UNUSED_VAR_ATTR_PATTERN.test(attribute.name)) continue;
      candidates.push(
        ...collectPatternBindings(
          source,
          attribute.valueStart,
          attribute.valueEnd,
          attribute.name === "v-for",
        ),
      );
    }
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 8. vue-doctor/reactivity/no-missing-await-nextTick
// ---------------------------------------------------------------------------------------------

export const fixMissingAwaitNextTick = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const range of getScriptRanges(source)) {
    const tokens = tokenizeJsRange(source, range.start, range.end);
    const pairs = buildDelimiterPairs(tokens);
    const insideAsync = computeAsyncFunctionState(tokens, pairs);

    for (let i = 0; i < tokens.length - 2; i++) {
      let callStartTok: number;
      let openParenTok: number;

      if (
        tokens[i].kind === "ident" &&
        tokens[i].value === "nextTick" &&
        tokens[i + 1].kind === "punct" &&
        tokens[i + 1].value === "("
      ) {
        if (i > 0 && tokens[i - 1].kind === "punct" && (tokens[i - 1].value === "." || tokens[i - 1].value === "?.")) {
          continue;
        }
        callStartTok = i;
        openParenTok = i + 1;
      } else if (
        i + 4 < tokens.length &&
        tokens[i].kind === "ident" &&
        (tokens[i].value === "Vue" || tokens[i].value === "this") &&
        tokens[i + 1].kind === "punct" &&
        tokens[i + 1].value === "." &&
        tokens[i + 2].kind === "ident" &&
        tokens[i + 2].value === (tokens[i].value === "this" ? "$nextTick" : "nextTick") &&
        tokens[i + 3].kind === "punct" &&
        tokens[i + 3].value === "("
      ) {
        if (i > 0 && tokens[i - 1].kind === "punct" && (tokens[i - 1].value === "." || tokens[i - 1].value === "?.")) {
          continue;
        }
        callStartTok = i;
        openParenTok = i + 3;
      } else {
        continue;
      }

      const closeParenTok = pairs.get(openParenTok);
      if (closeParenTok === undefined || closeParenTok !== openParenTok + 1) continue;

      const nextTok = closeParenTok + 1 < tokens.length ? tokens[closeParenTok + 1] : undefined;
      if (nextTok?.kind === "punct" && (nextTok.value === "." || nextTok.value === "?.")) continue;

      const callStart = tokens[callStartTok].start;
      const callEnd = tokens[closeParenTok].end;
      const isStatement = isStandaloneStatementStart(source, tokens, pairs, callStartTok);
      const isAsyncContext = insideAsync[callStartTok];

      candidates.push({
        start: callStart,
        end: callEnd,
        replacement: isStatement && isAsyncContext ? `await ${source.slice(callStart, callEnd)}` : null,
      });
    }
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 9. vue-doctor/performance/no-permanent-will-change
// ---------------------------------------------------------------------------------------------

const CSS_WILL_CHANGE_PATTERN = /will-change\s*:\s*([^;}"'\r\n]+)(;?)/gi;

const collectCssWillChangeCandidates = (source: string, start: number, end: number): Candidate[] => {
  const candidates: Candidate[] = [];
  const slice = source.slice(start, end);
  for (const match of slice.matchAll(CSS_WILL_CHANGE_PATTERN)) {
    const absStart = start + match.index;
    const absEnd = absStart + match[0].length;
    const value = match[1].trim();
    if (value.toLowerCase() === "auto") {
      candidates.push({ start: absStart, end: absEnd, replacement: null });
      continue;
    }
    const lineStart = source.lastIndexOf("\n", absStart - 1) + 1;
    const rawLineEnd = source.indexOf("\n", absEnd);
    const lineEnd = rawLineEnd === -1 ? source.length : rawLineEnd;
    const before = source.slice(lineStart, absStart);
    const after = source.slice(absEnd, lineEnd).replace(/\r$/, "");
    if (/^[ \t]*$/.test(before) && /^[ \t]*(?:\/\*.*?\*\/[ \t]*)?$/.test(after)) {
      const removalEnd = rawLineEnd !== -1 ? rawLineEnd + 1 : source.length;
      candidates.push({ start: lineStart, end: removalEnd, replacement: "" });
    } else {
      let trimEnd = absEnd;
      while (trimEnd < end && (source[trimEnd] === " " || source[trimEnd] === "\t")) trimEnd++;
      let trimStart = absStart;
      if (trimEnd === end || source[trimEnd] === '"' || source[trimEnd] === "'" || source[trimEnd] === "}") {
        while (trimStart > start && (source[trimStart - 1] === " " || source[trimStart - 1] === "\t")) trimStart--;
      }
      candidates.push({ start: trimStart, end: trimEnd, replacement: "" });
    }
  }
  return candidates;
};

const collectJsWillChangeCandidates = (source: string, start: number, end: number): Candidate[] => {
  const candidates: Candidate[] = [];
  const tokens = tokenizeJsRange(source, start, end);
  for (let i = 0; i < tokens.length - 2; i++) {
    const key = tokens[i];
    const colon = tokens[i + 1];
    const val = tokens[i + 2];
    if (key.kind !== "ident" || key.value !== "willChange" || colon.kind !== "punct" || colon.value !== ":") {
      continue;
    }
    const prev = i > 0 ? tokens[i - 1] : undefined;
    if (!prev || prev.kind !== "punct" || (prev.value !== "{" && prev.value !== ",")) continue;
    const next = i + 3 < tokens.length ? tokens[i + 3] : undefined;
    if (!next || next.kind !== "punct" || (next.value !== "," && next.value !== "}")) continue;
    if (val.kind !== "string") continue;

    const strVal = val.value.slice(1, -1);
    if (strVal === "auto") {
      candidates.push({ start: key.start, end: val.end, replacement: null });
      continue;
    }

    const lineStart = source.lastIndexOf("\n", key.start - 1) + 1;
    const rawLineEnd = source.indexOf("\n", val.end);
    const lineEnd = rawLineEnd === -1 ? source.length : rawLineEnd;
    const hasTrailingComma = next.value === ",";
    const afterEnd = hasTrailingComma ? next.end : val.end;
    const before = source.slice(lineStart, key.start);
    const after = source.slice(afterEnd, lineEnd).replace(/\r$/, "");

    // Standalone property on its own line in a multi-line object literal.
    if (/^[ \t]*$/.test(before) && /^[ \t]*(?:\/\/[^\r\n]*)?$/.test(after) && prev.value === "," && rawLineEnd !== -1) {
      candidates.push({ start: lineStart, end: rawLineEnd + 1, replacement: "" });
      continue;
    }

    // Single-line object literal cases.
    if (prev.value === "{" && next.value === "}") {
      candidates.push({ start: prev.end, end: next.start, replacement: "" });
    } else if (hasTrailingComma) {
      let removeEnd = next.end;
      while (removeEnd < source.length && (source[removeEnd] === " " || source[removeEnd] === "\t")) removeEnd++;
      candidates.push({ start: key.start, end: removeEnd, replacement: "" });
    } else {
      // Last property on a single line: remove the preceding `, ` as well.
      candidates.push({ start: prev.start, end: val.end, replacement: "" });
    }
  }
  return candidates;
};

export const fixNoPermanentWillChange = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  const sfc = parseSfcBlocks(source);
  if (sfc.hasSfcTags) {
    for (const range of sfc.styles) {
      candidates.push(...collectCssWillChangeCandidates(source, range.start, range.end));
    }
    for (const tag of collectTemplateStartTags(source)) {
      for (const attr of tag.attributes) {
        if (attr.name.toLowerCase() === "style" && attr.quote !== "") {
          candidates.push(...collectCssWillChangeCandidates(source, attr.valueStart, attr.valueEnd));
        }
      }
    }
    for (const range of sfc.scripts) {
      candidates.push(...collectJsWillChangeCandidates(source, range.start, range.end));
    }
  } else {
    const jsCandidates = collectJsWillChangeCandidates(source, 0, source.length);
    if (jsCandidates.length > 0) {
      candidates.push(...jsCandidates);
    } else {
      candidates.push(...collectCssWillChangeCandidates(source, 0, source.length));
    }
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 10. vue-doctor/correctness/no-prevent-default
// ---------------------------------------------------------------------------------------------

const EVENT_ATTR_NAME_PATTERN = /^(?:@|v-on:)([A-Za-z0-9_:-]+(?:\.[A-Za-z0-9_-]+)*)$/;
const ARROW_PREVENT_DEFAULT_PATTERN =
  /^\(\s*([A-Za-z_$][\w$]*)(?:\s*:\s*[^)]+)?\s*\)\s*=>\s*(?:\{\s*([A-Za-z_$][\w$]*)\.preventDefault\s*\(\s*\)\s*;?\s*([\s\S]*?)\s*\}|([A-Za-z_$][\w$]*)\.preventDefault\s*\(\s*\)\s*;?)$|^([A-Za-z_$][\w$]*)\s*=>\s*(?:\{\s*([A-Za-z_$][\w$]*)\.preventDefault\s*\(\s*\)\s*;?\s*([\s\S]*?)\s*\}|([A-Za-z_$][\w$]*)\.preventDefault\s*\(\s*\)\s*;?)$/;
const EVENT_VAR_PREVENT_DEFAULT_PATTERN = /^\$event\.preventDefault\s*\(\s*\)\s*(?:;\s*([\s\S]*))?$/;

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isSimpleHandlerBody = (body: string, forbiddenIdentifier?: string): boolean => {
  if (!body) return true;
  if (/[;{}]|\b(?:return|const|let|var|throw|if|for|while|switch|try)\b/.test(body)) return false;
  if (
    forbiddenIdentifier &&
    new RegExp(`(?:^|[^A-Za-z0-9_$.])${escapeRegex(forbiddenIdentifier)}(?![A-Za-z0-9_$])`).test(body)
  ) {
    return false;
  }
  return true;
};

export const fixNoPreventDefault = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const tag of collectTemplateStartTags(source)) {
    for (const attribute of tag.attributes) {
      const nameMatch = EVENT_ATTR_NAME_PATTERN.exec(attribute.name);
      if (!nameMatch || attribute.quote === "") continue;
      const modifiers = attribute.name.split(".").slice(1);
      if (modifiers.includes("prevent")) {
        candidates.push({ start: attribute.start, end: attribute.end, replacement: null });
        continue;
      }

      const expr = (attribute.value ?? "").trim();
      let handlerExpr: string | null = null;

      const arrowMatch = ARROW_PREVENT_DEFAULT_PATTERN.exec(expr);
      if (arrowMatch) {
        const param = arrowMatch[1] ?? arrowMatch[5];
        const target = arrowMatch[2] ?? arrowMatch[4] ?? arrowMatch[6] ?? arrowMatch[8];
        const rest = (arrowMatch[3] ?? arrowMatch[7] ?? "").replace(/;\s*$/, "").trim();
        if (param === target && isSimpleHandlerBody(rest, param)) {
          handlerExpr = rest;
        }
      } else {
        const dollarMatch = EVENT_VAR_PREVENT_DEFAULT_PATTERN.exec(expr);
        if (dollarMatch) {
          const rest = (dollarMatch[1] ?? "").replace(/;\s*$/, "").trim();
          if (isSimpleHandlerBody(rest)) handlerExpr = rest;
        }
      }

      let replacement: string | null = null;
      if (handlerExpr !== null) {
        const newAttrName = `${attribute.name}.prevent`;
        replacement = handlerExpr === "" ? newAttrName : `${newAttrName}=${attribute.quote}${handlerExpr}${attribute.quote}`;
      }
      candidates.push({ start: attribute.start, end: attribute.end, replacement });
    }
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 11. vue-doctor/performance/js-hoist-regexp
// ---------------------------------------------------------------------------------------------

interface LoopRecord {
  headerStartTok: number;
  endTok: number;
  canHoistAbove: boolean;
}

const findLoopsInTokens = (tokens: readonly JsToken[], pairs: ReadonlyMap<number, number>): LoopRecord[] => {
  const loops: LoopRecord[] = [];
  const isBlockOrProgramPrev = (tokIdx: number): boolean => {
    if (tokIdx === 0) return true;
    const prev = tokens[tokIdx - 1];
    return prev.kind === "punct" && (prev.value === "{" || prev.value === "}" || prev.value === ";");
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.kind !== "ident") continue;
    if (i > 0 && tokens[i - 1].kind === "punct" && (tokens[i - 1].value === "." || tokens[i - 1].value === "?.")) {
      continue;
    }

    if (tok.value === "for" || tok.value === "while") {
      // Skip the `while (...)` tail of a `do { ... } while (...)` statement.
      if (tok.value === "while" && i > 0 && tokens[i - 1].kind === "punct" && tokens[i - 1].value === "}") {
        continue;
      }
      let parenOpen = i + 1;
      if (tok.value === "for" && tokens[parenOpen]?.kind === "ident" && tokens[parenOpen].value === "await") {
        parenOpen++;
      }
      if (tokens[parenOpen]?.kind !== "punct" || tokens[parenOpen].value !== "(") continue;
      const parenClose = pairs.get(parenOpen);
      if (parenClose === undefined) continue;
      const bodyStart = parenClose + 1;
      let endTok = bodyStart;
      if (tokens[bodyStart]?.kind === "punct" && tokens[bodyStart].value === "{") {
        endTok = pairs.get(bodyStart) ?? bodyStart;
      } else {
        while (endTok < tokens.length && !(tokens[endTok].kind === "punct" && tokens[endTok].value === ";")) {
          if (tokens[endTok].kind === "punct" && OPEN_DELIMITERS.has(tokens[endTok].value)) {
            endTok = pairs.get(endTok) ?? endTok;
          }
          endTok++;
        }
      }
      loops.push({ headerStartTok: i, endTok, canHoistAbove: isBlockOrProgramPrev(i) });
    } else if (tok.value === "do" && tokens[i + 1]?.kind === "punct" && tokens[i + 1].value === "{") {
      const bodyClose = pairs.get(i + 1);
      if (bodyClose === undefined) continue;
      let endTok = bodyClose;
      if (tokens[bodyClose + 1]?.kind === "ident" && tokens[bodyClose + 1].value === "while" && tokens[bodyClose + 2]?.value === "(") {
        endTok = pairs.get(bodyClose + 2) ?? bodyClose;
        if (tokens[endTok + 1]?.kind === "punct" && tokens[endTok + 1].value === ";") endTok++;
      }
      loops.push({ headerStartTok: i, endTok, canHoistAbove: isBlockOrProgramPrev(i) });
    }
  }
  return loops;
};

const allocateRegexName = (source: string, usedNames: Set<string>): string => {
  const candidates = ["hoistedRegex", "regexPattern"];
  for (const base of candidates) {
    if (!usedNames.has(base) && !new RegExp(`\\b${base}\\b`).test(source)) {
      usedNames.add(base);
      return base;
    }
  }
  let suffix = 2;
  while (true) {
    const name = `hoistedRegex${suffix}`;
    if (!usedNames.has(name) && !new RegExp(`\\b${name}\\b`).test(source)) {
      usedNames.add(name);
      return name;
    }
    suffix++;
  }
};

export const fixJsHoistRegexp = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  interface HoistCandidate extends Candidate {
    hoistOffset: number;
    exprText: string;
  }

  const candidates: HoistCandidate[] = [];
  for (const range of getScriptRanges(source)) {
    const tokens = tokenizeJsRange(source, range.start, range.end);
    const pairs = buildDelimiterPairs(tokens);
    const loops = findLoopsInTokens(tokens, pairs);
    if (loops.length === 0) continue;

    for (let i = 0; i < tokens.length - 3; i++) {
      if (
        tokens[i].kind !== "ident" ||
        tokens[i].value !== "new" ||
        tokens[i + 1].kind !== "ident" ||
        tokens[i + 1].value !== "RegExp" ||
        tokens[i + 2].kind !== "punct" ||
        tokens[i + 2].value !== "("
      ) {
        continue;
      }
      const close = pairs.get(i + 2);
      if (close === undefined) continue;

      const enclosing = loops.filter((loop) => loop.headerStartTok < i && close <= loop.endTok);
      if (enclosing.length === 0) continue;
      // Hoist above the outermost enclosing loop so nested loops do not re-trigger the rule.
      const outermost = enclosing[0];
      const exprStart = tokens[i].start;
      const exprEnd = tokens[close].end;
      const args = splitTokenArgs(tokens, pairs, i + 2, close);

      let canHoist = outermost.canHoistAbove && (args.length === 1 || args.length === 2);
      if (canHoist) {
        for (const arg of args) {
          if (arg.endToken - arg.startToken !== 1 || unquoteLiteralToken(tokens[arg.startToken]) === null) {
            canHoist = false;
            break;
          }
        }
      }
      if (canHoist && args.length === 2) {
        const flags = unquoteLiteralToken(tokens[args[1].startToken])!;
        // `/g` and `/y` regexes mutate `lastIndex` and cannot safely be shared across iterations.
        if (/[gy]/.test(flags)) canHoist = false;
      }

      candidates.push({
        start: exprStart,
        end: exprEnd,
        replacement: canHoist ? "__HOIST__" : null,
        hoistOffset: tokens[outermost.headerStartTok].start,
        exprText: source.slice(exprStart, exprEnd),
      });
    }
  }

  const selected = [...selectReported(source, candidates, locations)].filter(
    (candidate): candidate is HoistCandidate => candidate.replacement !== null,
  );
  if (selected.length === 0) return { code: source, fixed: 0 };

  const usedNames = new Set<string>();
  const eol = endOfLine(source);
  const insertionsByOffset = new Map<number, string[]>();
  const edits: Array<{ start: number; end: number; text: string }> = [];

  for (const candidate of selected) {
    const varName = allocateRegexName(source, usedNames);
    edits.push({ start: candidate.start, end: candidate.end, text: varName });
    const list = insertionsByOffset.get(candidate.hoistOffset) ?? [];
    list.push(`const ${varName} = ${candidate.exprText};`);
    insertionsByOffset.set(candidate.hoistOffset, list);
  }

  for (const [offset, declarations] of insertionsByOffset) {
    const lineStart = source.lastIndexOf("\n", offset - 1) + 1;
    const beforeOnLine = source.slice(lineStart, offset);
    if (/^[ \t]*$/.test(beforeOnLine)) {
      const indent = beforeOnLine;
      edits.push({ start: offset, end: offset, text: `${declarations.join(`${eol}${indent}`)}${eol}${indent}` });
    } else {
      edits.push({ start: offset, end: offset, text: `${declarations.join(" ")} ` });
    }
  }

  // Apply edits back to front; insertions at `offset` happen before replacements at `start > offset`.
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  let code = source;
  let previousStart = Number.POSITIVE_INFINITY;
  for (const edit of edits) {
    if (edit.end > previousStart) continue;
    code = code.slice(0, edit.start) + edit.text + code.slice(edit.end);
    previousStart = edit.start;
  }
  return { code, fixed: selected.length };
};

// ---------------------------------------------------------------------------------------------
// 12. vue-doctor/performance/js-tosorted-immutable (UNSAFE)
// ---------------------------------------------------------------------------------------------

const UNSAFE_COLLECTION_PREFIX = /^(?:new\s+(?:Set|Map|WeakSet|WeakMap)\b)/;
const UNSAFE_ITERATOR_SUFFIX = /\.(?:values|keys|entries|matchAll)\s*\(\s*$/;

const needsMemberParens = (tokens: readonly JsToken[], pairs: ReadonlyMap<number, number>, startTok: number, endTok: number): boolean => {
  if (endTok - startTok === 1) return false;
  if (
    tokens[startTok].kind === "punct" &&
    tokens[startTok].value === "(" &&
    pairs.get(startTok) === endTok - 1
  ) {
    return false;
  }
  let cursor = startTok;
  while (cursor < endTok) {
    const tok = tokens[cursor];
    if (tok.kind === "punct" && OPEN_DELIMITERS.has(tok.value)) {
      const close = pairs.get(cursor);
      cursor = close !== undefined && close < endTok ? close + 1 : cursor + 1;
      continue;
    }
    if (
      (tok.kind === "punct" && tok.value !== "." && tok.value !== "?.") ||
      (tok.kind === "ident" && ["new", "await", "yield", "typeof", "void", "delete", "in", "instanceof"].includes(tok.value))
    ) {
      return true;
    }
    cursor++;
  }
  return false;
};

export const fixJsToSortedImmutable = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const range of getScriptRanges(source)) {
    const tokens = tokenizeJsRange(source, range.start, range.end);
    const pairs = buildDelimiterPairs(tokens);
    for (let i = 0; i < tokens.length - 4; i++) {
      if (tokens[i].kind !== "punct" || tokens[i].value !== "[") continue;
      const closeBracket = pairs.get(i);
      if (closeBracket === undefined || closeBracket + 3 >= tokens.length) continue;
      if (
        tokens[closeBracket + 1].kind !== "punct" ||
        tokens[closeBracket + 1].value !== "." ||
        tokens[closeBracket + 2].kind !== "ident" ||
        tokens[closeBracket + 2].value !== "sort" ||
        tokens[closeBracket + 3].kind !== "punct" ||
        tokens[closeBracket + 3].value !== "("
      ) {
        continue;
      }

      const start = tokens[i].start;
      const end = tokens[closeBracket + 2].end;
      const spreadTok = tokens[i + 1];
      let replacement: string | null = null;

      if (
        spreadTok?.kind === "punct" &&
        spreadTok.value === "..." &&
        i + 2 < closeBracket &&
        !hasCommentBetween(source, tokens[i].start, tokens[closeBracket].end)
      ) {
        let hasTopLevelComma = false;
        let cursor = i + 2;
        while (cursor < closeBracket) {
          if (tokens[cursor].kind === "punct" && OPEN_DELIMITERS.has(tokens[cursor].value)) {
            cursor = (pairs.get(cursor) ?? cursor) + 1;
            continue;
          }
          if (tokens[cursor].kind === "punct" && tokens[cursor].value === ",") {
            hasTopLevelComma = true;
            break;
          }
          cursor++;
        }
        if (!hasTopLevelComma) {
          const targetStart = tokens[i + 2].start;
          const targetEnd = tokens[closeBracket - 1].end;
          const targetText = source.slice(targetStart, targetEnd).trim();
          if (
            targetText &&
            !UNSAFE_COLLECTION_PREFIX.test(targetText) &&
            !UNSAFE_ITERATOR_SUFFIX.test(targetText)
          ) {
            const receiver = needsMemberParens(tokens, pairs, i + 2, closeBracket) ? `(${targetText})` : targetText;
            replacement = `${receiver}.toSorted`;
          }
        }
      }

      candidates.push({ start, end, replacement });
    }
  }
  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 13. vue-doctor/performance/no-transition-all (UNSAFE)
// ---------------------------------------------------------------------------------------------

const splitCssCommaList = (value: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
};

const rewriteTransitionAllValue = (rawValue: string, isPropertyListOnly: boolean): string | null => {
  const importantMatch = /\s*!important\s*$/i.exec(rawValue);
  const important = importantMatch ? importantMatch[0] : "";
  const body = important ? rawValue.slice(0, rawValue.length - important.length) : rawValue;
  const segments = splitCssCommaList(body);
  let changed = false;

  const rewritten = segments.map((segment) => {
    const match = /^(\s*)all\b(.*)$/s.exec(segment);
    if (!match) return segment;
    changed = true;
    const [, leading, rest] = match;
    const trailingSpace = /(\s*)$/.exec(rest)?.[1] ?? "";
    const suffix = rest.trimEnd();
    if (isPropertyListOnly || !suffix) return `${leading}opacity, transform${suffix}${trailingSpace}`;
    return `${leading}opacity${suffix}, transform${suffix}${trailingSpace}`;
  });

  if (!changed) return null;
  return `${rewritten.join(",")}${important}`;
};

const CSS_TRANSITION_DECL_PATTERN = /(transition(?:-property)?)\s*:\s*([^;}"'\r\n]+)(;?)/gi;

const rewriteCssTransitionsInText = (text: string): string | null => {
  let changed = false;
  const replaced = text.replace(CSS_TRANSITION_DECL_PATTERN, (full, propName: string, rawVal: string, semi: string) => {
    const nextVal = rewriteTransitionAllValue(rawVal, propName.toLowerCase() === "transition-property");
    if (nextVal === null) return full;
    changed = true;
    return `${propName}: ${nextVal.trimStart()}${semi}`;
  });
  return changed ? replaced : null;
};

export const fixNoTransitionAll = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  const sfc = parseSfcBlocks(source);

  if (sfc.hasSfcTags) {
    for (const range of sfc.styles) {
      const slice = source.slice(range.start, range.end);
      for (const match of slice.matchAll(CSS_TRANSITION_DECL_PATTERN)) {
        const absStart = range.start + match.index;
        const absEnd = absStart + match[0].length;
        const nextVal = rewriteTransitionAllValue(match[2], match[1].toLowerCase() === "transition-property");
        candidates.push({
          start: absStart,
          end: absEnd,
          replacement: nextVal === null ? null : `${match[1]}: ${nextVal.trimStart()}${match[3]}`,
        });
      }
    }

    for (const tag of collectTemplateStartTags(source)) {
      for (const attr of tag.attributes) {
        if (attr.name.toLowerCase() !== "style" || attr.quote === "") continue;
        const slice = source.slice(attr.valueStart, attr.valueEnd);
        for (const match of slice.matchAll(CSS_TRANSITION_DECL_PATTERN)) {
          const absStart = attr.valueStart + match.index;
          const absEnd = absStart + match[0].length;
          const nextVal = rewriteTransitionAllValue(match[2], match[1].toLowerCase() === "transition-property");
          candidates.push({
            start: absStart,
            end: absEnd,
            replacement: nextVal === null ? null : `${match[1]}: ${nextVal.trimStart()}${match[3]}`,
          });
        }
      }
    }
  }

  const jsCandidates: Candidate[] = [];
  for (const range of getScriptRanges(source)) {
    const tokens = tokenizeJsRange(source, range.start, range.end);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (
        tok.kind === "ident" &&
        (tok.value === "transition" || tok.value === "transitionProperty") &&
        tokens[i + 1]?.kind === "punct" &&
        tokens[i + 1].value === ":" &&
        tokens[i + 2]?.kind === "string"
      ) {
        const valTok = tokens[i + 2];
        const quote = valTok.value[0];
        const inner = valTok.value.slice(1, -1);
        const nextVal = rewriteTransitionAllValue(inner, tok.value === "transitionProperty");
        jsCandidates.push({
          start: tok.start,
          end: valTok.end,
          replacement:
            nextVal === null ? null : `${source.slice(tok.start, valTok.start)}${quote}${nextVal}${quote}`,
        });
        i += 2;
        continue;
      }

      if (tok.kind === "string" && /\btransition(?:-property)?\s*:\s*all\b/i.test(tok.value)) {
        const quote = tok.value[0];
        const inner = tok.value.slice(1, -1);
        const rewritten = rewriteCssTransitionsInText(inner);
        jsCandidates.push({
          start: tok.start,
          end: tok.end,
          replacement: rewritten === null ? null : `${quote}${rewritten}${quote}`,
        });
      } else if (tok.kind === "string" && tok.value.includes("transition-all")) {
        jsCandidates.push({ start: tok.start, end: tok.end, replacement: null });
      }
    }
  }
  candidates.push(...jsCandidates);

  if (!sfc.hasSfcTags && jsCandidates.length === 0) {
    for (const match of source.matchAll(CSS_TRANSITION_DECL_PATTERN)) {
      const absStart = match.index;
      const absEnd = absStart + match[0].length;
      const nextVal = rewriteTransitionAllValue(match[2], match[1].toLowerCase() === "transition-property");
      candidates.push({
        start: absStart,
        end: absEnd,
        replacement: nextVal === null ? null : `${match[1]}: ${nextVal.trimStart()}${match[3]}`,
      });
    }
  }

  return applyCandidates(source, candidates, locations);
};

// ---------------------------------------------------------------------------------------------
// 14. vue-doctor/server/server-no-console-in-handler (UNSAFE)
// ---------------------------------------------------------------------------------------------

const DEBUG_CONSOLE_METHODS = new Set(["log", "debug", "trace"]);

export const fixServerNoConsoleInHandler = (source: string, locations: readonly FixLocation[]): CodemodResult => {
  const candidates: Candidate[] = [];
  for (const range of getScriptRanges(source)) {
    const tokens = tokenizeJsRange(source, range.start, range.end);
    const pairs = buildDelimiterPairs(tokens);
    for (let i = 0; i < tokens.length - 3; i++) {
      if (
        tokens[i].kind !== "ident" ||
        tokens[i].value !== "console" ||
        tokens[i + 1].kind !== "punct" ||
        tokens[i + 1].value !== "." ||
        tokens[i + 2].kind !== "ident" ||
        !DEBUG_CONSOLE_METHODS.has(tokens[i + 2].value) ||
        tokens[i + 3].kind !== "punct" ||
        tokens[i + 3].value !== "("
      ) {
        continue;
      }
      if (i > 0 && tokens[i - 1].kind === "punct" && (tokens[i - 1].value === "." || tokens[i - 1].value === "?.")) {
        continue;
      }
      const close = pairs.get(i + 3);
      if (close === undefined) continue;

      const callStart = tokens[i].start;
      const callEnd = tokens[close].end;
      const nextTok = close + 1 < tokens.length ? tokens[close + 1] : undefined;
      const afterStmtTok = nextTok?.kind === "punct" && nextTok.value === ";" ? tokens[close + 2] : nextTok;
      const endsCleanly =
        !afterStmtTok ||
        afterStmtTok.start > callEnd &&
          (source.slice(callEnd, afterStmtTok.start).includes("\n") ||
            nextTok?.value === ";" ||
            afterStmtTok.value === "}");

      if (!isStandaloneStatementStart(source, tokens, pairs, i) || !endsCleanly) {
        candidates.push({ start: callStart, end: callEnd, replacement: null });
        continue;
      }

      const removal = expandStandaloneStatementRemoval(source, callStart, callEnd);
      candidates.push({ start: removal.start, end: removal.end, replacement: "" });
    }
  }
  const result = applyCandidates(source, candidates, locations);
  const removed = [...selectReported(source, candidates, locations)]
    .filter((candidate) => candidate.replacement === "")
    .map((candidate) => source.slice(candidate.start, candidate.end));
  return { code: removeDeadLocals(result.code, removed), fixed: result.fixed };
};

/** `const x = load(a)` whose `x` is now unused keeps the call, which may have side effects. */
const keepOnlyTheCall = (code: string, escapedName: string): string =>
  code.replace(
    new RegExp(
      `^([ \\t]*)const ${escapedName} = ((?:await )?[A-Za-z_$][\\w$]*(?:\\??\\.[A-Za-z_$][\\w$]*)*\\(.*\\));?([ \\t]*\\r?\\n)`,
      "m",
    ),
    (match: string, indent: string, call: string, end: string) => {
      const tokens = tokenizeJsRange(call, 0, call.length);
      const open = tokens.findIndex((token) => token.kind === "punct" && token.value === "(");
      // Only one call: `a(1) + b(2)` also starts and ends like a call.
      return buildDelimiterPairs(tokens).get(open) === tokens.length - 1 ? `${indent}${call};${end}` : match;
    },
  );

/** `const x = <literal or property chain>` has no side effect, so it can go with its only reader. */
const removeDeadLocals = (code: string, removedTexts: readonly string[]): string => {
  const names = new Set(removedTexts.flatMap((text) => text.match(/(?<![.\w$])[A-Za-z_$][\w$]*/g) ?? []));
  let current = code;
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const word = new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`, "g");
    if ((current.match(word)?.length ?? 0) !== 1) continue;
    const declaration = new RegExp(
      `^[ \\t]*const ${escaped} = (?:-?\\d[\\d_.]*|"[^"\\n\\\\]*"|'[^'\\n\\\\]*'|[A-Za-z_$][\\w$]*(?:\\??\\.[A-Za-z_$][\\w$]*)*);?[ \\t]*\\r?\\n`,
      "m",
    );
    current = current.replace(declaration, "");
    current = keepOnlyTheCall(current, escaped);
  }
  return current;
};

// ---------------------------------------------------------------------------------------------
// Registry of codemods
// ---------------------------------------------------------------------------------------------

/**
 * Every codemod by canonical rule ID. A rule is `fixable: true` in the registry exactly when it is
 * listed here (enforced by tests/fix-codemods.test.ts).
 *
 * `vue/require-v-for-key` deliberately has none: a correct key is a unique, stable identity from
 * the data, which a codemod cannot know. `item.id` is a guess about the data's shape, and the
 * index (the only always-available value) silences the rule without changing how Vue patches the list.
 */
export const CODEMODS: ReadonlyMap<string, Codemod> = new Map(
  (
    [
      {
        ruleId: "vue-doctor/bundle-size/no-full-lodash-import",
        columnUnit: "utf8",
        safety: "safe",
        description: 'Rewrites `import { debounce } from "lodash"` to per-method imports (`lodash/debounce.js`)',
        appliesTo: (filePath) => SCRIPT_FILE_PATTERN.test(filePath),
        apply: fixFullLodashImport,
      },
      {
        ruleId: "vue/no-template-target-blank",
        columnUnit: "utf16",
        safety: "safe",
        description: 'Adds or completes `rel="noopener noreferrer"` on `<a target="_blank">` links',
        appliesTo: (filePath) => VUE_FILE_PATTERN.test(filePath),
        apply: fixTemplateTargetBlank,
      },
      {
        ruleId: "vue-doctor/performance/client-passive-event-listeners",
        columnUnit: "utf8",
        safety: "safe",
        description: "Adds `{ passive: true }` to scroll-blocking `addEventListener` calls",
        appliesTo: (filePath) => SCRIPT_FILE_PATTERN.test(filePath),
        apply: fixClientPassiveEventListeners,
      },
      {
        ruleId: "vue-doctor/nuxt/nuxt-no-a-element",
        columnUnit: "utf16",
        safety: "safe",
        description: 'Rewrites static internal `<a href="/...">` tags to `<NuxtLink to="/...">`',
        appliesTo: (filePath) => VUE_FILE_PATTERN.test(filePath),
        apply: fixNuxtNoAElement,
      },
      {
        ruleId: "vue-doctor/nuxt/nuxt-no-head-import",
        columnUnit: "utf8",
        safety: "safe",
        description: "Removes redundant auto-imported `useHead` / `useSeoMeta` imports",
        appliesTo: (filePath) => SCRIPT_FILE_PATTERN.test(filePath),
        apply: fixNuxtNoHeadImport,
      },
      {
        ruleId: "vue-doctor/server/secure-cookie-flags",
        columnUnit: "utf8",
        safety: "safe",
        description: 'Adds missing `httpOnly: true`, `secure: true`, `sameSite: "lax"` to `setCookie` options',
        appliesTo: (filePath) => SCRIPT_FILE_PATTERN.test(filePath),
        apply: fixSecureCookieFlags,
      },
      {
        ruleId: "vue/no-unused-vars",
        columnUnit: "utf16",
        safety: "safe",
        description: "Prefixes unused `v-for` or slot-scope variables with `_`",
        appliesTo: (filePath) => VUE_FILE_PATTERN.test(filePath),
        apply: fixVueUnusedVars,
      },
      {
        ruleId: "vue-doctor/reactivity/no-missing-await-nextTick",
        columnUnit: "utf8",
        safety: "safe",
        description: "Inserts `await ` before bare `nextTick()` calls inside `async` functions",
        appliesTo: (filePath) => SCRIPT_FILE_PATTERN.test(filePath),
        apply: fixMissingAwaitNextTick,
      },
      {
        ruleId: "vue-doctor/performance/no-permanent-will-change",
        columnUnit: "utf8",
        safety: "safe",
        description: "Removes static `will-change` CSS declarations and `willChange` style properties",
        appliesTo: (filePath) => STYLE_OR_SCRIPT_FILE_PATTERN.test(filePath),
        apply: fixNoPermanentWillChange,
      },
      {
        ruleId: "vue-doctor/correctness/no-prevent-default",
        columnUnit: "utf16",
        safety: "safe",
        description: 'Rewrites simple inline `@event="(e) => { e.preventDefault(); ... }"` to `@event.prevent="..."`',
        appliesTo: (filePath) => VUE_FILE_PATTERN.test(filePath),
        apply: fixNoPreventDefault,
      },
      {
        ruleId: "vue-doctor/performance/js-hoist-regexp",
        columnUnit: "utf8",
        safety: "safe",
        description: "Hoists literal `new RegExp(...)` out of loops to a `const` declaration",
        appliesTo: (filePath) => SCRIPT_FILE_PATTERN.test(filePath),
        apply: fixJsHoistRegexp,
      },
      {
        ruleId: "vue-doctor/performance/js-tosorted-immutable",
        columnUnit: "utf8",
        safety: "unsafe",
        description: "Rewrites `[...arr].sort(...)` to `arr.toSorted(...)`",
        appliesTo: (filePath) => SCRIPT_FILE_PATTERN.test(filePath),
        apply: fixJsToSortedImmutable,
      },
      {
        ruleId: "vue-doctor/performance/no-transition-all",
        columnUnit: "utf8",
        safety: "unsafe",
        description: "Rewrites `transition: all` to `transition: opacity, transform` preserving duration/easing",
        appliesTo: (filePath) => STYLE_OR_SCRIPT_FILE_PATTERN.test(filePath),
        apply: fixNoTransitionAll,
      },
      {
        ruleId: "vue-doctor/server/server-no-console-in-handler",
        columnUnit: "utf8",
        safety: "unsafe",
        description: "Removes standalone `console.log/debug/trace` statement lines in server handlers, and locals only they read",
        appliesTo: (filePath) => SCRIPT_FILE_PATTERN.test(filePath),
        apply: fixServerNoConsoleInHandler,
      },
    ] satisfies Codemod[]
  ).map((codemod) => [codemod.ruleId, codemod]),
);

/** Converts an analyzer column (1-based, in `unit`) to a 1-based UTF-16 column on `lineText`. */
export const toUtf16Column = (lineText: string, column: number, unit: Codemod["columnUnit"]): number => {
  if (column <= 0 || unit === "utf16") return column;
  const targetBytes = column - 1;
  let bytes = 0;
  let index = 0;
  while (index < lineText.length && bytes < targetBytes) {
    const codePoint = lineText.codePointAt(index)!;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
    index += codePoint > 0xffff ? 2 : 1;
  }
  return index + 1;
};

export interface ApplyCodemodsResult {
  code: string;
  /** Fixed findings per canonical rule ID. */
  fixedRules: Record<string, number>;
  changed: boolean;
}

export interface ApplyCodemodsOptions {
  /** Include codemods marked `safety: "unsafe"`. Default `false`. */
  unsafe?: boolean;
}

/**
 * Applies the codemods for the reported findings of one file. `findings` maps canonical rule IDs to
 * the locations as the analyzer reported them (columns in the codemod's `columnUnit`); rules
 * without a codemod are ignored. By default only `safety: "safe"` codemods run (`unsafe: true`
 * enables unsafe ones too).
 */
export const applyCodemods = (
  source: string,
  filePath: string,
  findings: ReadonlyMap<string, readonly FixLocation[]>,
  options: ApplyCodemodsOptions = {},
): ApplyCodemodsResult => {
  const includeUnsafe = options.unsafe === true;
  let current = source;
  const fixedRules: Record<string, number> = {};
  for (const [ruleId, codemod] of CODEMODS) {
    if (!includeUnsafe && codemod.safety === "unsafe") continue;
    const reported = findings.get(ruleId);
    if (!reported || reported.length === 0 || !codemod.appliesTo(filePath)) continue;
    // The locations refer to the original text; an earlier codemod may have added lines.
    const locations = translateLocations(source, current, reported, codemod.columnUnit);
    const result = codemod.apply(current, locations);
    if (result.fixed > 0) {
      current = result.code;
      fixedRules[ruleId] = result.fixed;
    }
  }
  return { code: current, fixedRules, changed: current !== source };
};

/**
 * Maps locations reported on `original` onto `current` (the text after earlier codemods) and
 * converts their columns to UTF-16. Lines are mapped through a line diff of the two texts, so an
 * earlier edit that added or removed lines does not shift a later codemod onto the wrong line; a
 * location on a line that an earlier codemod changed is dropped.
 */
const translateLocations = (
  original: string,
  current: string,
  reported: readonly FixLocation[],
  unit: Codemod["columnUnit"],
): FixLocation[] => {
  const originalLines = original.split("\n");
  const lineMap = original === current ? null : mapUnchangedLines(originalLines, current.split("\n"));
  const locations: FixLocation[] = [];
  for (const { line, column } of reported) {
    const lineText = originalLines[line - 1];
    if (lineText === undefined) continue;
    const mappedLine = lineMap ? lineMap.get(line) : line;
    if (mappedLine === undefined) continue;
    locations.push({ line: mappedLine, column: toUtf16Column(lineText.replace(/\r$/, ""), column, unit) });
  }
  return locations;
};

/** 1-based line numbers of `a` that survive unchanged in `b`, mapped to their line in `b`. */
const mapUnchangedLines = (a: readonly string[], b: readonly string[]): Map<number, number> => {
  const map = new Map<number, number>();
  for (const [kind, aIndex, bIndex] of diffLines(a, b)) {
    if (kind === " ") map.set(aIndex + 1, bIndex + 1);
  }
  return map;
};

type DiffOperation = [kind: " " | "-" | "+", aIndex: number, bIndex: number];

/**
 * Line diff (Myers' O(ND) algorithm) as a list of operations: `" "` keeps line `aIndex` of `a`
 * (which is line `bIndex` of `b`), `"-"` removes line `aIndex`, `"+"` adds line `bIndex`.
 */
export const diffLines = (a: readonly string[], b: readonly string[]): DiffOperation[] => {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = false;
  for (let d = 0; d <= max && !found; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  const operations: DiffOperation[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const vd = trace[d];
    const k = x - y;
    const previousK = k === -d || (k !== d && vd[offset + k - 1] < vd[offset + k + 1]) ? k + 1 : k - 1;
    const previousX = vd[offset + previousK];
    const previousY = previousX - previousK;
    while (x > previousX && y > previousY) {
      x--;
      y--;
      operations.push([" ", x, y]);
    }
    if (d > 0) {
      if (x === previousX) operations.push(["+", x, previousY]);
      else operations.push(["-", previousX, y]);
    }
    x = previousX;
    y = previousY;
  }
  return operations.reverse();
};

const DIFF_CONTEXT_LINES = 3;

/** A git-style unified diff (3 lines of context) between two versions of a file; "" when equal. */
export const createUnifiedDiff = (filePath: string, original: string, modified: string): string => {
  if (original === modified) return "";
  const a = original.split(/\r?\n/);
  const b = modified.split(/\r?\n/);
  const operations = diffLines(a, b);
  const output = [`--- a/${filePath}`, `+++ b/${filePath}`];
  let index = 0;
  while (index < operations.length) {
    if (operations[index][0] === " ") {
      index++;
      continue;
    }
    // Grow the hunk while changes are separated by at most 2 * context unchanged lines.
    const hunkStart = Math.max(0, index - DIFF_CONTEXT_LINES);
    let hunkEnd = index;
    let unchangedRun = 0;
    for (let cursor = index; cursor < operations.length; cursor++) {
      if (operations[cursor][0] === " ") {
        unchangedRun++;
        if (unchangedRun > 2 * DIFF_CONTEXT_LINES) break;
      } else {
        unchangedRun = 0;
        hunkEnd = cursor;
      }
    }
    const hunkStop = Math.min(operations.length, hunkEnd + 1 + DIFF_CONTEXT_LINES);
    const hunk = operations.slice(hunkStart, hunkStop);
    const aLines = hunk.filter(([kind]) => kind !== "+");
    const bLines = hunk.filter(([kind]) => kind !== "-");
    // An empty side is numbered by the line it follows (git's `-0,0` for an insertion at the top).
    const aStart = aLines.length > 0 ? aLines[0][1] + 1 : hunk[0][1];
    const bStart = bLines.length > 0 ? bLines[0][2] + 1 : hunk[0][2];
    output.push(`@@ -${aStart},${aLines.length} +${bStart},${bLines.length} @@`);
    for (const [kind, aIndex, bIndex] of hunk) output.push(`${kind}${kind === "+" ? b[bIndex] : a[aIndex]}`);
    index = hunkStop;
  }
  return output.join("\n");
};
