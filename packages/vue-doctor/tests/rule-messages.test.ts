import path from "node:path";
import { describe, expect, it } from "vitest";
import giantComponentCases from "../src/plugin/rules/architecture/no-giant-component.cases.js";
import { FS_RULES } from "../src/plugin/registry.js";
import { runFsRuleCase } from "./support/run-fs-rule-cases.js";
import { runOxlintOnFiles } from "./support/run-rule-cases.js";

const messagesFor = async (ruleId: string, filename: string, code: string): Promise<string[]> => {
  const [result] = await runOxlintOnFiles([{ filename, code }]);
  return result.findings.filter((finding) => finding.rule === ruleId).map((finding) => finding.message);
};

const sfc = (script: string): string => `<script setup lang="ts">\n${script}\n</script>\n<template><p>{{ props.a }}</p></template>\n`;

describe("rule messages", () => {
  it("prefer-defineProps-destructure repeats the type argument that is in the code", async () => {
    const rule = "prefer-defineProps-destructure";
    const read = "const a = computed(() => props.a);";
    expect(await messagesFor(rule, "src/A.vue", sfc(`const props = defineProps<CardProps>();\n${read}`))).toEqual([
      "const props = defineProps<CardProps>() is only read as `props.x` — destructure it: const { x, y = default } = defineProps<CardProps>()",
    ]);
    expect(await messagesFor(rule, "src/A.vue", sfc(`const props = withDefaults(defineProps<CardProps>(), { a: 1 });\n${read}`))).toEqual([
      "const props = withDefaults(defineProps<CardProps>(), …) is only read as `props.x` — destructure it: const { x, y = default } = defineProps<CardProps>()",
    ]);
    expect(await messagesFor(rule, "src/A.vue", sfc(`const props = defineProps(["a"]);\n${read}`))).toEqual([
      "const props = defineProps() is only read as `props.x` — destructure it: const { x, y = default } = defineProps()",
    ]);
    expect(await messagesFor(rule, "src/A.vue", sfc(`const props = defineProps<{ a: "x" | "y" }>();\n${read}`))).toEqual([
      "const props = defineProps<…>() is only read as `props.x` — destructure it: const { x, y = default } = defineProps<…>()",
    ]);
  });

  it("no-giant-component says it counted the script of a .vue file", async () => {
    const [vueFile, , moduleFile] = giantComponentCases.invalid;
    expect((await messagesFor("no-giant-component", vueFile.filename!, vueFile.code))[0]).toMatch(/^Component script has 351 lines/);
    expect((await messagesFor("no-giant-component", moduleFile.filename!, moduleFile.code))[0]).toMatch(/^Component file has 322 lines/);
  });

  it("js-min-max-loop names the function that matches the sort order", async () => {
    const message = async (code: string): Promise<string> => (await messagesFor("js-min-max-loop", "src/a.ts", code))[0];
    expect(await message("export const x = v.sort((a, b) => a - b)[0];\n")).toContain("Math.min(");
    expect(await message("export const x = v.sort((a, b) => b - a)[0];\n")).toContain("Math.max(");
    expect(await message("export const x = v.sort((a, b) => b - a)[v.length - 1];\n")).toContain("Math.min(");
  });

  it("js-set-map-lookups does not advise a Set before the loop for a list the loop fills", async () => {
    const code = "export const f = (xs) => { const seen = []; for (const x of xs) { if (!seen.includes(x)) seen.push(x); } return seen; };\n";
    expect((await messagesFor("js-set-map-lookups", "src/a.ts", code))[0]).toContain("collect into a Set");
  });

  it("no-dependency-install-scripts points a workspace at the root, where the allowlist is read", () => {
    const rule = FS_RULES.find(({ ruleMeta }) => ruleMeta.id === "no-dependency-install-scripts")!;
    const lock = JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/esbuild": { version: "0.25.0", hasInstallScript: true } } });
    const manifest = JSON.stringify({ name: "app", dependencies: { esbuild: "1" } });
    const own = runFsRuleCase(rule, { name: "own", files: { "package.json": manifest, "package-lock.json": lock } });
    expect(own[0].message).not.toContain("workspace root");

    const files = { "package.json": manifest, "../package.json": JSON.stringify({ workspaces: ["app"] }), "../package-lock.json": lock };
    const [finding] = runFsRuleCase(rule, { name: "workspace", files });
    expect(finding.message).toContain(`record the review at the workspace root, ..${path.posix.sep}`);
  });
});
