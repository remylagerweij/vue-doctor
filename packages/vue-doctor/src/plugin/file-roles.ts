import { toProjectRelative } from "./test-files.js";

/**
 * JavaScript that is not application source: third-party files copied into the repository (minified
 * bundles, `vendor/`, the static `public/` and `static/` folders) and Node-only build tooling
 * (`scripts/`, `build/`, `*.config.*`). `.vue` files are always application source.
 */
const VENDORED_OR_BUILD_FILE_PATTERNS: readonly RegExp[] = [
  /\.min\.[cm]?js$/,
  /(?:^|\/)(?:vendors?|third[-_]party|public|static)\//,
  /(?:^|\/)(?:scripts|build)\//,
  /(?:^|\/)[\w.-]+\.config\.[cm]?[jt]s$/,
];

export const isVendoredOrBuildFile = (filename: string, root?: string): boolean => {
  if (filename.endsWith(".vue")) return false;
  const relative = toProjectRelative(filename, root);
  return VENDORED_OR_BUILD_FILE_PATTERNS.some((pattern) => pattern.test(relative));
};
