import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CODEMODS, applyCodemods, type CodemodSafety, type FixLocation } from "../src/fix/codemods.js";
import { planFixes } from "../src/fix/runner.js";
import type { Diagnostic } from "../src/types.js";

interface Scenario {
  filePath: string;
  safety: CodemodSafety;
  input: string;
  needle: string;
  expected: string;
}

const locateInUnit = (source: string, needle: string, unit: "utf8" | "utf16"): FixLocation => {
  const index = source.indexOf(needle);
  if (index === -1) throw new Error(`Needle "${needle}" not found in:\n${source}`);
  const before = source.slice(0, index);
  const line = before.split("\n").length;
  const lineStart = before.lastIndexOf("\n") + 1;
  const linePrefix = source.slice(lineStart, index);
  const column = unit === "utf8" ? Buffer.byteLength(linePrefix, "utf8") + 1 : linePrefix.length + 1;
  return { line, column };
};

const CODEMOD_SCENARIOS: Record<string, Scenario> = {
  "vue-doctor/bundle-size/no-full-lodash-import": {
    filePath: "src/utils.ts",
    safety: "safe",
    input: `import { debounce } from "lodash";\nexport { debounce };\n`,
    needle: "import",
    expected: `import debounce from "lodash/debounce.js";\nexport { debounce };\n`,
  },
  "vue/no-template-target-blank": {
    filePath: "src/Link.vue",
    safety: "safe",
    input: `<template>\n  <a href="https://example.com" target="_blank">Docs</a>\n</template>\n`,
    needle: "target",
    expected: `<template>\n  <a href="https://example.com" target="_blank" rel="noopener noreferrer">Docs</a>\n</template>\n`,
  },
  "vue-doctor/performance/client-passive-event-listeners": {
    filePath: "src/scroll.ts",
    safety: "safe",
    input: `window.addEventListener("touchmove", onMove);\n`,
    needle: "window",
    expected: `window.addEventListener("touchmove", onMove, { passive: true });\n`,
  },
  "vue-doctor/nuxt/nuxt-no-a-element": {
    filePath: "pages/index.vue",
    safety: "safe",
    input: `<template>\n  <a href="/pricing">Pricing</a>\n</template>\n`,
    needle: "<a",
    expected: `<template>\n  <NuxtLink to="/pricing">Pricing</NuxtLink>\n</template>\n`,
  },
  "vue-doctor/nuxt/nuxt-no-head-import": {
    filePath: "pages/about.vue",
    safety: "safe",
    input: `<script setup>\nimport { useHead } from "@unhead/vue";\nuseHead({ title: "About" });\n</script>\n`,
    needle: "import",
    expected: `<script setup>\nuseHead({ title: "About" });\n</script>\n`,
  },
  "vue-doctor/server/secure-cookie-flags": {
    filePath: "server/api/login.post.ts",
    safety: "safe",
    input: `export default defineEventHandler((event) => {\n  setCookie(event, "session", "abc", { httpOnly: true });\n});\n`,
    needle: "setCookie",
    expected: `export default defineEventHandler((event) => {\n  setCookie(event, "session", "abc", { httpOnly: true, secure: true, sameSite: "lax" });\n});\n`,
  },
  "vue/no-unused-vars": {
    filePath: "src/List.vue",
    safety: "safe",
    input: `<template>\n  <li v-for="(item, idx) in items" :key="item.id">{{ item.name }}</li>\n</template>\n`,
    needle: "idx",
    expected: `<template>\n  <li v-for="(item, _idx) in items" :key="item.id">{{ item.name }}</li>\n</template>\n`,
  },
  "vue-doctor/reactivity/no-missing-await-nextTick": {
    filePath: "src/Focus.vue",
    safety: "safe",
    input: `<script setup>\nasync function focusInput() {\n  nextTick();\n}\n</script>\n`,
    needle: "nextTick",
    expected: `<script setup>\nasync function focusInput() {\n  await nextTick();\n}\n</script>\n`,
  },
  "vue-doctor/performance/no-permanent-will-change": {
    filePath: "src/Card.vue",
    safety: "safe",
    input: `<template><div style="will-change: transform; color: red;"></div></template>\n`,
    needle: "will-change",
    expected: `<template><div style="color: red;"></div></template>\n`,
  },
  "vue-doctor/correctness/no-prevent-default": {
    filePath: "src/Form.vue",
    safety: "safe",
    input: `<template>\n  <form @submit="(e) => { e.preventDefault(); save(); }" />\n</template>\n`,
    needle: "@submit",
    expected: `<template>\n  <form @submit.prevent="save()" />\n</template>\n`,
  },
  "vue-doctor/performance/js-hoist-regexp": {
    filePath: "src/match.ts",
    safety: "safe",
    input: `export function anyMatch(lines: string[]) {\n  for (const line of lines) {\n    if (new RegExp("^a+$").test(line)) return true;\n  }\n  return false;\n}\n`,
    needle: "new RegExp",
    expected: `export function anyMatch(lines: string[]) {\n  const hoistedRegex = new RegExp("^a+$");\n  for (const line of lines) {\n    if (hoistedRegex.test(line)) return true;\n  }\n  return false;\n}\n`,
  },
  "vue-doctor/performance/js-tosorted-immutable": {
    filePath: "src/sort.ts",
    safety: "unsafe",
    input: `export const sorted = [...items].sort((a, b) => a - b);\n`,
    needle: "[...items]",
    expected: `export const sorted = items.toSorted((a, b) => a - b);\n`,
  },
  "vue-doctor/performance/no-transition-all": {
    filePath: "src/Anim.vue",
    safety: "unsafe",
    input: `<style>\n.card { transition: all 200ms ease-out; }\n</style>\n`,
    needle: "transition:",
    expected: `<style>\n.card { transition: opacity 200ms ease-out, transform 200ms ease-out; }\n</style>\n`,
  },
  "vue-doctor/server/server-no-console-in-handler": {
    filePath: "server/api/users.get.ts",
    safety: "unsafe",
    input: `export default defineEventHandler(() => {\n  console.log("debug");\n  return [];\n});\n`,
    needle: "console.log",
    expected: `export default defineEventHandler(() => {\n  return [];\n});\n`,
  },
};

describe("codemod idempotency & safety matrix", () => {
  it("covers every registered codemod in CODEMODS", () => {
    expect(Object.keys(CODEMOD_SCENARIOS).sort()).toEqual([...CODEMODS.keys()].sort());
  });

  for (const [ruleId, scenario] of Object.entries(CODEMOD_SCENARIOS)) {
    describe(ruleId, () => {
      it("transforms validly, is idempotent on stale locations, and honours safety filtering", () => {
        const codemod = CODEMODS.get(ruleId)!;
        expect(codemod).toBeDefined();
        expect(codemod.safety).toBe(scenario.safety);
        expect(codemod.appliesTo(scenario.filePath)).toBe(true);

        const reportedLoc = locateInUnit(scenario.input, scenario.needle, codemod.columnUnit);
        const findings = new Map([[ruleId, [reportedLoc]]]);

        // Safe-only pass: safe codemods apply, unsafe codemods are skipped.
        const safePass = applyCodemods(scenario.input, scenario.filePath, findings);
        if (scenario.safety === "safe") {
          expect(safePass.changed).toBe(true);
          expect(safePass.code).toBe(scenario.expected);
          expect(safePass.fixedRules).toEqual({ [ruleId]: 1 });
        } else {
          expect(safePass.changed).toBe(false);
          expect(safePass.code).toBe(scenario.input);
          expect(safePass.fixedRules).toEqual({});
        }

        // Full pass (with unsafe: true): always transforms on first pass.
        const firstPass = applyCodemods(scenario.input, scenario.filePath, findings, { unsafe: true });
        expect(firstPass.changed).toBe(true);
        expect(firstPass.code).toBe(scenario.expected);
        expect(firstPass.fixedRules).toEqual({ [ruleId]: 1 });

        // Second pass with the same (now stale) locations must produce zero changes.
        const secondPass = applyCodemods(firstPass.code, scenario.filePath, findings, { unsafe: true });
        expect(secondPass.changed).toBe(false);
        expect(secondPass.code).toBe(firstPass.code);
        expect(secondPass.fixedRules).toEqual({});

        // Direct codemod invocation must also be idempotent.
        const utf16Loc = locateInUnit(scenario.input, scenario.needle, "utf16");
        const directSecond = codemod.apply(firstPass.code, [utf16Loc]);
        expect(directSecond.fixed).toBe(0);
        expect(directSecond.code).toBe(firstPass.code);
      });
    });
  }
});

describe("planFixes safe vs. unsafe filtering", () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const makeDiag = (filePath: string, plugin: string, rule: string, line: number, column: number): Diagnostic => ({
    filePath,
    plugin,
    rule,
    severity: "warning",
    message: "",
    help: "",
    line,
    column,
    category: "Performance",
  });

  it("plans only safe codemods by default and includes unsafe codemods when unsafe: true", () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vdoc-plan-unsafe-")));
    tempDirs.push(dir);
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    const file = path.join(dir, "src", "perf.ts");
    const source = `window.addEventListener("wheel", onWheel);\nexport const sorted = [...items].sort();\n`;
    fs.writeFileSync(file, source);

    const diagnostics = [
      makeDiag("src/perf.ts", "vue-doctor", "performance/client-passive-event-listeners", 1, 1),
      makeDiag("src/perf.ts", "vue-doctor", "performance/js-tosorted-immutable", 2, 23),
    ];

    const safePlan = planFixes(dir, diagnostics);
    expect(safePlan.entries).toHaveLength(1);
    expect(safePlan.entries[0].fixedRules).toEqual({
      "vue-doctor/performance/client-passive-event-listeners": 1,
    });
    expect(safePlan.entries[0].fixed).toContain("{ passive: true }");
    expect(safePlan.entries[0].fixed).toContain("[...items].sort()");

    const unsafePlan = planFixes(dir, diagnostics, { unsafe: true });
    expect(unsafePlan.entries).toHaveLength(1);
    expect(unsafePlan.entries[0].fixedRules).toEqual({
      "vue-doctor/performance/client-passive-event-listeners": 1,
      "vue-doctor/performance/js-tosorted-immutable": 1,
    });
    expect(unsafePlan.entries[0].fixed).toContain("items.toSorted()");
  });
});
