import { VUE_FILE_PATTERN } from "../constants.js";
import type { Diagnostic, VueDoctorConfig } from "../types.js";
import { filterDiagnostics } from "./filter-diagnostics.js";
import { normalizeRelativePath } from "./list-source-files.js";

export const computeVueIncludePaths = (includePaths: string[]): string[] =>
  includePaths.filter((filePath) => VUE_FILE_PATTERN.test(filePath));

const OWN_EMITS_RULE = "correctness/require-emits-declaration";
const UPSTREAM_EMITS_RULE = "vue/require-explicit-emits";

/**
 * Both emits rules see `this.$emit("x")` in a script. The upstream one points at the event name, on
 * the line of the call or (wrapped call) the next one; keep only that finding for the same call.
 */
const dropDuplicateEmits = (diagnostics: Diagnostic[]): Diagnostic[] => {
  const reported = new Set(
    diagnostics.filter(({ rule }) => rule === UPSTREAM_EMITS_RULE).map(({ filePath, line }) => `${normalizeRelativePath(filePath)}:${line}`),
  );
  if (reported.size === 0) return diagnostics;
  return diagnostics.filter(({ rule, filePath, line }) => {
    if (rule !== OWN_EMITS_RULE) return true;
    const file = normalizeRelativePath(filePath);
    return !reported.has(`${file}:${line}`) && !reported.has(`${file}:${line + 1}`);
  });
};

export const combineDiagnostics = (
  lintDiagnostics: Diagnostic[],
  deadCodeDiagnostics: Diagnostic[],
  _directory: string,
  _isDiffMode: boolean,
  userConfig: VueDoctorConfig | null,
): Diagnostic[] => {
  const allDiagnostics = [...lintDiagnostics, ...deadCodeDiagnostics];
  // After the config, so turning one of the rules off leaves the other in charge.
  return dropDuplicateEmits(filterDiagnostics(allDiagnostics, userConfig));
};
