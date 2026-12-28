// Single source of truth for documentation links. Moving the docs to a custom domain only needs
// this constant (plus redirects); the docs site reads DOCS_BASE for its path prefix.
export const DOCS_BASE_URL = "https://remylagerweij.github.io/vue-doctor";

export const SOURCE_FILE_PATTERN =/\.(vue|tsx?|jsx?|mjs|cjs)$/;

export const VUE_FILE_PATTERN = /\.(vue|tsx?|jsx?)$/;

export const MILLISECONDS_PER_SECOND = 1000;

export const ERROR_PREVIEW_LENGTH_CHARS = 200;

export const PERFECT_SCORE = 100;

export const SCORE_GREAT_THRESHOLD = 90;

export const SCORE_GOOD_THRESHOLD = 75;

export const SCORE_OK_THRESHOLD = 50;

export const SCORE_BAR_WIDTH_CHARS = 50;

export const SUMMARY_BOX_HORIZONTAL_PADDING_CHARS = 1;

export const SUMMARY_BOX_OUTER_INDENT_CHARS = 2;

export const GIT_LS_FILES_MAX_BUFFER_BYTES = 50 * 1024 * 1024;

// HACK: Windows CreateProcessW limits total command-line length to 32,767 chars.
// Use a conservative threshold to leave room for the executable path and quoting overhead.
export const SPAWN_ARGS_MAX_LENGTH_CHARS = 24_000;

export const DEFAULT_BRANCH_CANDIDATES = ["main", "master"];

/** Points a rule costs when its findings are widespread; the share a single finding costs is below. */
export const ERROR_RULE_PENALTY = 4;

export const WARNING_RULE_PENALTY = 2;

/** Fraction of the penalty a rule costs however rare its findings are; the rest scales with density. */
export const ERROR_BASE_SHARE = 0.5;

export const WARNING_BASE_SHARE = 0.1;

/** Findings per source file at which a rule costs its full penalty (one in twenty files). */
export const FULL_PENALTY_DENSITY = 0.05;

/** Smaller projects count as this many files, so a single finding in one is not "widespread". */
export const MIN_SCORED_SOURCE_FILES = 50;

/** Style preferences (`stylistic` rules) cost this fraction of a normal rule. */
export const STYLISTIC_RULE_WEIGHT = 0.25;

/** Version of the score formula (documented in docs/guide/scoring.md); bump it when scores change. */
export const SCORE_VERSION = 3;

/** The overall score never exceeds this while a high-confidence security error is present. */
export const SECURITY_ERROR_SCORE_CAP = 50;

/** The overall score never exceeds this while a critical secret finding (error severity) is present. */
export const CRITICAL_SECRET_SCORE_CAP = 30;

export const VERSION = process.env.VERSION ?? "2.0.0";

export const OXLINT_NODE_REQUIREMENT = "^22.12.0 || >=24.0.0";
