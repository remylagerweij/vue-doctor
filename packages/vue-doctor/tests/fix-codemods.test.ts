import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CODEMODS,
  applyCodemods,
  createUnifiedDiff,
  fixClientPassiveEventListeners,
  fixFullLodashImport,
  fixJsHoistRegexp,
  fixJsToSortedImmutable,
  fixMissingAwaitNextTick,
  fixNoPermanentWillChange,
  fixNoPreventDefault,
  fixNoTransitionAll,
  fixNuxtNoAElement,
  fixNuxtNoHeadImport,
  fixSecureCookieFlags,
  fixServerNoConsoleInHandler,
  fixTemplateTargetBlank,
  fixVueUnusedVars,
  toUtf16Column,
  type FixLocation,
} from "../src/fix/codemods.js";
import { planFixes, writeFixes } from "../src/fix/runner.js";
import { RULE_REGISTRY, getCanonicalRuleId } from "../src/plugin/registry.js";
import type { Diagnostic } from "../src/types.js";

const LODASH = "vue-doctor/bundle-size/no-full-lodash-import";
const TARGET_BLANK = "vue/no-template-target-blank";

/** 1-based line and UTF-16 column of the `occurrence`-th match of `needle` in `source`. */
const locate = (source: string, needle: string, occurrence = 0): FixLocation => {
  let index = -1;
  for (let count = 0; count <= occurrence; count++) {
    index = source.indexOf(needle, index + 1);
    if (index === -1) throw new Error(`"${needle}" #${occurrence} not found`);
  }
  const before = source.slice(0, index);
  const line = before.split("\n").length;
  return { line, column: index - before.lastIndexOf("\n") };
};

/** Applies a codemod with the given needles reported, and again on its output (idempotence). */
const fixTwice = (
  fix: (source: string, locations: readonly FixLocation[]) => { code: string; fixed: number },
  source: string,
  needles: string[],
) => {
  const locations = needles.map((needle) => locate(source, needle));
  const first = fix(source, locations);
  const second = fix(first.code, locations);
  expect(second.code).toBe(first.code);
  expect(second.fixed).toBe(0);
  return first;
};

describe("fix: registry and codemods agree", () => {
  it("marks exactly the rules with a codemod as fixable", () => {
    const fixable = RULE_REGISTRY.filter((meta) => meta.fixable).map(getCanonicalRuleId).sort();
    expect(fixable).toEqual([...CODEMODS.keys()].sort());
  });

  it("keys every codemod by a canonical registry ID", () => {
    const canonical = new Set(RULE_REGISTRY.map(getCanonicalRuleId));
    for (const [ruleId, codemod] of CODEMODS) {
      expect(canonical.has(ruleId), ruleId).toBe(true);
      expect(codemod.ruleId).toBe(ruleId);
    }
  });

  it("has no codemod for vue/require-v-for-key (a key cannot be guessed)", () => {
    expect(CODEMODS.has("vue/require-v-for-key")).toBe(false);
  });

  it("registers at least 14 codemods with explicit safety levels", () => {
    expect(CODEMODS.size).toBeGreaterThanOrEqual(14);
    for (const codemod of CODEMODS.values()) {
      expect(["safe", "unsafe"]).toContain(codemod.safety);
    }
  });
});

describe("fix: vue-doctor/bundle-size/no-full-lodash-import", () => {
  it("rewrites a reported named import into per-method imports", () => {
    const source = `import { debounce, throttle } from "lodash";\nexport { debounce, throttle };\n`;
    const result = fixTwice(fixFullLodashImport, source, ["import"]);
    expect(result.fixed).toBe(1);
    expect(result.code).toBe(
      `import debounce from "lodash/debounce.js";\nimport throttle from "lodash/throttle.js";\nexport { debounce, throttle };\n`,
    );
  });

  it("keeps aliases, quote style, a missing semicolon and the indentation", () => {
    const source = `<script setup>\n  import {\n    debounce as deb,\n    pick,\n  } from 'lodash'\n</script>\n`;
    const result = fixTwice(fixFullLodashImport, source, ["import"]);
    expect(result.code).toBe(
      `<script setup>\n  import deb from 'lodash/debounce.js'\n  import pick from 'lodash/pick.js'\n</script>\n`,
    );
  });

  it.each([
    ["a default import", `import _ from "lodash";\n`],
    ["a namespace import", `import * as _ from "lodash";\n`],
    ["a default plus named import", `import _, { debounce } from "lodash";\n`],
    ["an inline type specifier", `import { type DebounceSettings, debounce } from "lodash";\n`],
    ["a wrapper method (chain)", `import { chain } from "lodash";\n`],
    ["a non-method export", `import { VERSION } from "lodash";\n`],
    ["a comment inside the braces", `import { debounce /* x */ } from "lodash";\n`],
  ])("leaves %s unchanged even when reported", (_name, source) => {
    const result = fixFullLodashImport(source, [locate(source, "import")]);
    expect(result).toEqual({ code: source, fixed: 0 });
  });

  it("leaves an unreported lodash import alone", () => {
    const source = `import { debounce } from "lodash";\nimport { pick } from "lodash";\n`;
    const result = fixFullLodashImport(source, [locate(source, "import", 1)]);
    expect(result.code).toBe(`import { debounce } from "lodash";\nimport pick from "lodash/pick.js";\n`);
  });

  it("never starts a match in a comment that mentions import", () => {
    const source = `// import helpers below\nimport { debounce } from "lodash";\n`;
    const result = fixFullLodashImport(source, [locate(source, "import {")]);
    expect(result.code).toBe(`// import helpers below\nimport debounce from "lodash/debounce.js";\n`);
  });
});

describe("fix: vue/no-template-target-blank", () => {
  it("adds rel after target on a reported link", () => {
    const source = `<template>\n  <a href="https://x.dev" target="_blank">x</a>\n</template>\n`;
    const result = fixTwice(fixTemplateTargetBlank, source, ["target"]);
    expect(result.code).toContain(`<a href="https://x.dev" target="_blank" rel="noopener noreferrer">x</a>`);
  });

  it("handles > inside quoted attribute values, self-closing tags and multi-line tags", () => {
    const source = `<template>\n  <a\n    @click="count > 1 && go()"\n    href="https://x.dev"\n    target="_blank"\n  />\n</template>\n`;
    const result = fixTwice(fixTemplateTargetBlank, source, ["target"]);
    expect(result.code).toBe(
      `<template>\n  <a\n    @click="count > 1 && go()"\n    href="https://x.dev"\n    target="_blank" rel="noopener noreferrer"\n  />\n</template>\n`,
    );
  });

  it.each([
    [`rel="nofollow"`, `rel="nofollow noopener noreferrer"`],
    [`rel='noopener'`, `rel='noopener noreferrer'`],
    [`rel=external`, `rel="external noopener noreferrer"`],
    [`rel`, `rel="noopener noreferrer"`],
  ])("completes an existing %s", (rel, expected) => {
    const source = `<template><a href="https://x.dev" ${rel} target="_blank">x</a></template>`;
    const result = fixTwice(fixTemplateTargetBlank, source, ["target"]);
    expect(result.code).toBe(`<template><a href="https://x.dev" ${expected} target="_blank">x</a></template>`);
  });

  it.each([
    ["a dynamic :rel", `<a href="https://x.dev" :rel="rel" target="_blank">x</a>`],
    ["a dynamic v-bind:rel", `<a href="https://x.dev" v-bind:rel="rel" target="_blank">x</a>`],
    ["an object v-bind", `<a href="https://x.dev" v-bind="attrs" target="_blank">x</a>`],
    ["a complete rel", `<a href="https://x.dev" rel="noopener noreferrer" target="_blank">x</a>`],
    ["a component tag", `<a-button href="https://x.dev" target="_blank">x</a-button>`],
    ["another element", `<router-link to="https://x.dev" target="_blank">x</router-link>`],
  ])("leaves a link with %s unchanged even when reported", (_name, tag) => {
    const source = `<template>\n  ${tag}\n</template>\n`;
    expect(fixTemplateTargetBlank(source, [locate(source, "target")])).toEqual({ code: source, fixed: 0 });
  });

  it("leaves an unreported link alone", () => {
    const source = `<template>\n  <a href="https://a.dev" target="_blank">a</a>\n  <a href="https://b.dev" target="_blank">b</a>\n</template>\n`;
    const result = fixTemplateTargetBlank(source, [locate(source, "target", 1)]);
    expect(result.code).toBe(
      `<template>\n  <a href="https://a.dev" target="_blank">a</a>\n  <a href="https://b.dev" target="_blank" rel="noopener noreferrer">b</a>\n</template>\n`,
    );
  });
});

describe("fix: applyCodemods", () => {
  it("leaves a file untouched when no finding has a codemod", () => {
    const source = `<template><li v-for="item in items">{{ item }}</li></template>\n`;
    const result = applyCodemods(source, "src/List.vue", new Map([["vue/require-v-for-key", [{ line: 1, column: 11 }]]]));
    expect(result).toEqual({ code: source, fixedRules: {}, changed: false });
  });

  it("leaves unreported matches of a fixable rule untouched", () => {
    const source = `import { debounce } from "lodash";\nitems.sort();\n`;
    const result = applyCodemods(source, "src/a.ts", new Map());
    expect(result.changed).toBe(false);
    expect(result.code).toBe(source);
  });

  it("converts oxlint's UTF-8 byte columns before matching", () => {
    const source = `const label = "日本語😀"; import { a } from "lodash"; import { b } from "lodash";\n`;
    const index = source.indexOf('import { b }');
    const byteColumn = Buffer.byteLength(source.slice(0, index)) + 1;
    expect(toUtf16Column(source, byteColumn, "utf8")).toBe(index + 1);
    const result = applyCodemods(source, "src/a.ts", new Map([[LODASH, [{ line: 1, column: byteColumn }]]]));
    expect(result.code).toBe(`const label = "日本語😀"; import { a } from "lodash"; import b from "lodash/b.js";\n`);
    expect(result.fixedRules).toEqual({ [LODASH]: 1 });
  });

  it("keeps later findings on their lines after an earlier codemod adds lines", () => {
    const source = `import { debounce, pick } from "lodash";\nexport const x = 1;\nexport const t = \`<a href="https://x.dev" target="_blank">x</a>\`;\n<a href="https://y.dev" target="_blank">y</a>\n`;
    const result = applyCodemods(
      source,
      "src/a.vue",
      new Map([
        [LODASH, [{ line: 1, column: 1 }]],
        [TARGET_BLANK, [{ line: 4, column: 22 }]],
      ]),
    );
    expect(result.code).toBe(
      `import debounce from "lodash/debounce.js";\nimport pick from "lodash/pick.js";\nexport const x = 1;\nexport const t = \`<a href="https://x.dev" target="_blank">x</a>\`;\n<a href="https://y.dev" target="_blank" rel="noopener noreferrer">y</a>\n`,
    );
    expect(result.fixedRules).toEqual({ [LODASH]: 1, [TARGET_BLANK]: 1 });
  });

  it("applies template codemods to .vue files only", () => {
    const source = `const html = '<a href="https://x.dev" target="_blank">x</a>';\n`;
    const result = applyCodemods(source, "src/a.ts", new Map([[TARGET_BLANK, [locate(source, "target")]]]));
    expect(result.changed).toBe(false);
  });

  it("skips unsafe codemods unless { unsafe: true } is passed", () => {
    const source = `export const sorted = [...items].sort();\n`;
    const findings = new Map([["vue-doctor/performance/js-tosorted-immutable", [locate(source, "[...items]")] ]]);
    const safeOnly = applyCodemods(source, "src/a.ts", findings);
    expect(safeOnly.changed).toBe(false);
    expect(safeOnly.code).toBe(source);

    const withUnsafe = applyCodemods(source, "src/a.ts", findings, { unsafe: true });
    expect(withUnsafe.changed).toBe(true);
    expect(withUnsafe.code).toBe(`export const sorted = items.toSorted();\n`);
    expect(withUnsafe.fixedRules).toEqual({ "vue-doctor/performance/js-tosorted-immutable": 1 });
  });
});

describe("fix: vue-doctor/performance/client-passive-event-listeners", () => {
  it("adds { passive: true } when options are omitted or boolean false", () => {
    const source = `window.addEventListener("wheel", onWheel);\nel.addEventListener("touchstart", onTouch, false);\n`;
    const first = fixTwice(fixClientPassiveEventListeners, source, ["window.addEventListener", "el.addEventListener"]);
    expect(first.fixed).toBe(2);
    expect(first.code).toBe(
      `window.addEventListener("wheel", onWheel, { passive: true });\nel.addEventListener("touchstart", onTouch, { passive: true });\n`,
    );
  });

  it("merges passive: true into an existing options object", () => {
    const source = `el.addEventListener("touchmove", onMove, { capture: true });\n`;
    const result = fixTwice(fixClientPassiveEventListeners, source, ["el"]);
    expect(result.code).toBe(`el.addEventListener("touchmove", onMove, { capture: true, passive: true });\n`);
  });

  it("leaves already-passive listeners and dynamic options untouched", () => {
    const source = `el.addEventListener("touchmove", onMove, { passive: false });\nel.addEventListener("wheel", onWheel, opts);\n`;
    expect(fixClientPassiveEventListeners(source, [locate(source, "el", 0), locate(source, "el", 1)])).toEqual({
      code: source,
      fixed: 0,
    });
  });
});

describe("fix: vue-doctor/nuxt/nuxt-no-a-element", () => {
  it("rewrites static internal <a href='/...'> to <NuxtLink to='/...'>", () => {
    const source = `<template>\n  <a href="/about" class="nav"><span>About</span></a>\n</template>\n`;
    const result = fixTwice(fixNuxtNoAElement, source, ["<a"]);
    expect(result.code).toBe(`<template>\n  <NuxtLink to="/about" class="nav"><span>About</span></NuxtLink>\n</template>\n`);
  });

  it("leaves external URLs, target=_blank, download, and dynamic :href untouched", () => {
    const source = [
      "<template>",
      '  <a href="https://example.com">Ext</a>',
      '  <a href="/tab" target="_blank">Tab</a>',
      '  <a href="/file.pdf" download>DL</a>',
      '  <a :href="route">Dyn</a>',
      "</template>",
    ].join("\n");
    const locations = [0, 1, 2, 3].map((i) => locate(source, "<a", i));
    expect(fixNuxtNoAElement(source, locations)).toEqual({ code: source, fixed: 0 });
  });
});

describe("fix: vue-doctor/nuxt/nuxt-no-head-import", () => {
  it("removes redundant useHead / useSeoMeta imports", () => {
    const source = `import { ref } from "vue";\nimport { useHead, useSeoMeta } from "@unhead/vue";\nconst x = ref(1);\n`;
    const result = fixTwice(fixNuxtNoHeadImport, source, ["import { useHead"]);
    expect(result.code).toBe(`import { ref } from "vue";\nconst x = ref(1);\n`);
  });

  it("leaves imports with other bindings, aliases, or type imports untouched", () => {
    const source = [
      'import { createHead, useHead } from "@vueuse/head";',
      'import { useHead as h } from "@unhead/vue";',
      'import head from "@vueuse/head";',
    ].join("\n");
    const locations = [0, 1, 2].map((i) => locate(source, "import", i));
    expect(fixNuxtNoHeadImport(source, locations)).toEqual({ code: source, fixed: 0 });
  });
});

describe("fix: vue-doctor/server/secure-cookie-flags", () => {
  it("adds missing flags to existing options or creates options when missing", () => {
    const source = [
      `setCookie(event, "session", "123");`,
      `setCookie(event, "auth_token", "xyz", { secure: true });`,
    ].join("\n") + "\n";
    const result = fixTwice(fixSecureCookieFlags, source, ['setCookie(event, "session"', 'setCookie(event, "auth_token"']);
    expect(result.fixed).toBe(2);
    expect(result.code).toBe(
      [
        `setCookie(event, "session", "123", { httpOnly: true, secure: true, sameSite: "lax" });`,
        `setCookie(event, "auth_token", "xyz", { secure: true, httpOnly: true, sameSite: "lax" });`,
      ].join("\n") + "\n",
    );
  });

  it("does not overwrite explicit false flags", () => {
    const source = `setCookie(event, "jwt", "1", { httpOnly: false, secure: true, sameSite: "lax" });\n`;
    expect(fixSecureCookieFlags(source, [locate(source, "setCookie")])).toEqual({ code: source, fixed: 0 });
  });
});

describe("fix: vue/no-unused-vars", () => {
  it("prefixes only the reported unused v-for or slot-scope identifier", () => {
    const source = `<template>\n  <li v-for="(item, index) in items" :key="item.id">{{ item.name }}</li>\n  <Comp v-slot="{ row, unused }">{{ row }}</Comp>\n</template>\n`;
    const result = fixTwice(fixVueUnusedVars, source, ["index", "unused"]);
    expect(result.fixed).toBe(2);
    expect(result.code).toBe(
      `<template>\n  <li v-for="(item, _index) in items" :key="item.id">{{ item.name }}</li>\n  <Comp v-slot="{ row, _unused }">{{ row }}</Comp>\n</template>\n`,
    );
  });

  it("skips already underscore-prefixed identifiers", () => {
    const source = `<template><li v-for="_item in items" :key="1">x</li></template>\n`;
    expect(fixVueUnusedVars(source, [locate(source, "_item")])).toEqual({ code: source, fixed: 0 });
  });
});

describe("fix: vue-doctor/reactivity/no-missing-await-nextTick", () => {
  it("inserts await inside async functions and leaves sync/top-level untouched", () => {
    const source = [
      "export async function focus(el) {",
      "  open.value = true;",
      "  nextTick();",
      "  items.forEach(() => { nextTick(); });",
      "}",
      "export function syncFn() { nextTick(); }",
    ].join("\n") + "\n";
    const locations = [0, 1, 2].map((i) => locate(source, "nextTick", i));
    const first = fixMissingAwaitNextTick(source, locations);
    const second = fixMissingAwaitNextTick(first.code, locations);
    expect(second).toEqual({ code: first.code, fixed: 0 });
    expect(first.fixed).toBe(1);
    expect(first.code).toContain("  await nextTick();\n");
    expect(first.code).toContain("items.forEach(() => { nextTick(); });");
    expect(first.code).toContain("export function syncFn() { nextTick(); }");
  });
});

describe("fix: vue-doctor/performance/no-permanent-will-change", () => {
  it("removes CSS will-change declarations and JS willChange properties", () => {
    const sfc = `<script setup>\nconst s = { overflow: "auto", willChange: "transform" };\n</script>\n<template><div style="color: red; will-change: opacity;"></div></template>\n<style>\n.a {\n  will-change: transform;\n  color: red;\n}\n</style>\n`;
    const result = fixTwice(fixNoPermanentWillChange, sfc, ["willChange:", "will-change: opacity;", "will-change: transform;"]);
    expect(result.fixed).toBe(3);
    expect(result.code).toBe(
      `<script setup>\nconst s = { overflow: "auto" };\n</script>\n<template><div style="color: red;"></div></template>\n<style>\n.a {\n  color: red;\n}\n</style>\n`,
    );
  });

  it("keeps will-change: auto untouched", () => {
    const source = `<style>.a { will-change: auto; }</style>\n`;
    expect(fixNoPermanentWillChange(source, [locate(source, "will-change")])).toEqual({ code: source, fixed: 0 });
  });
});

describe("fix: vue-doctor/correctness/no-prevent-default", () => {
  it("rewrites inline arrow and $event preventDefault handlers to .prevent modifier", () => {
    const source = [
      "<template>",
      '  <form @submit="(e) => { e.preventDefault(); save(); }" />',
      '  <form @submit="$event.preventDefault(); submitForm()" />',
      '  <form @submit="(e) => { e.preventDefault(); submitWith(e); }" />',
      "</template>",
    ].join("\n") + "\n";
    const result = fixTwice(fixNoPreventDefault, source, ["@submit", '@submit="$event', '@submit="(e) => { e.preventDefault(); submitWith']);
    expect(result.fixed).toBe(2);
    expect(result.code).toBe(
      [
        "<template>",
        '  <form @submit.prevent="save()" />',
        '  <form @submit.prevent="submitForm()" />',
        '  <form @submit="(e) => { e.preventDefault(); submitWith(e); }" />',
        "</template>",
      ].join("\n") + "\n",
    );
  });
});

describe("fix: vue-doctor/performance/js-hoist-regexp", () => {
  it("hoists literal new RegExp out of a loop and declines stateful /g or dynamic args", () => {
    const source = [
      "export function check(lines: string[], term: string) {",
      "  for (const line of lines) {",
      '    if (new RegExp("^a+$", "i").test(line)) return true;',
      '    new RegExp("x", "g").test(line);',
      "    new RegExp(term).test(line);",
      "  }",
      "  return false;",
      "}",
    ].join("\n") + "\n";
    const result = fixTwice(fixJsHoistRegexp, source, ['new RegExp("^a+$"', 'new RegExp("x"', "new RegExp(term)"]);
    expect(result.fixed).toBe(1);
    expect(result.code).toContain('  const hoistedRegex = new RegExp("^a+$", "i");\n  for (const line of lines) {\n    if (hoistedRegex.test(line)) return true;');
    expect(result.code).toContain('new RegExp("x", "g")');
    expect(result.code).toContain("new RegExp(term)");
  });
});

describe("fix: vue-doctor/performance/js-tosorted-immutable", () => {
  it("rewrites [...arr].sort(...) to arr.toSorted(...) and declines multi-spreads", () => {
    const source = `const a = [...items].sort((x, y) => x - y);\nconst b = [...x, ...y].sort();\n`;
    const result = fixTwice(fixJsToSortedImmutable, source, ["[...items]", "[...x"]);
    expect(result.fixed).toBe(1);
    expect(result.code).toBe(`const a = items.toSorted((x, y) => x - y);\nconst b = [...x, ...y].sort();\n`);
  });
});

describe("fix: vue-doctor/performance/no-transition-all", () => {
  it("rewrites transition: all while preserving duration/easing suffix", () => {
    const source = `const s = { transition: "all 0.3s ease" };\nconst css = "a { transition: all .2s }";\n`;
    const result = fixTwice(fixNoTransitionAll, source, ["transition:", '"a {']);
    expect(result.fixed).toBe(2);
    expect(result.code).toBe(
      `const s = { transition: "opacity 0.3s ease, transform 0.3s ease" };\nconst css = "a { transition: opacity .2s, transform .2s }";\n`,
    );
  });
});

describe("fix: vue-doctor/server/server-no-console-in-handler", () => {
  it("removes standalone console.log statements and declines non-standalone expressions", () => {
    const source = [
      "export default defineEventHandler(() => {",
      '  console.log("debug");',
      "  return console.log('inline') ?? [];",
      "});",
    ].join("\n") + "\n";
    const result = fixTwice(fixServerNoConsoleInHandler, source, ['console.log("debug")', "console.log('inline')"]);
    expect(result.fixed).toBe(1);
    expect(result.code).toBe(
      ["export default defineEventHandler(() => {", "  return console.log('inline') ?? [];", "});"].join("\n") + "\n",
    );
  });
});

describe("fix: locals only the removed console call read", () => {
  const remove = (lines: string[]): string =>
    fixTwice(fixServerNoConsoleInHandler, `${lines.join("\n")}\n`, ["console.log("]).code;

  it("removes a const whose value has no side effect", () => {
    expect(remove(["export default defineEventHandler((e) => {", "  const path = e.node.req.url;", "  console.log(path);", "  return 1;", "});"])).toBe(
      "export default defineEventHandler((e) => {\n  return 1;\n});\n",
    );
  });

  it.each([
    ["  const id = createId();", "  createId();"],
    ["  const id = await api.load(e, { a: (1) })", "  await api.load(e, { a: (1) });"],
  ])("keeps only the call of %s", (declaration, call) => {
    expect(remove(["export default defineEventHandler(async (e) => {", declaration, "  console.log(id);", "  return 1;", "});"])).toBe(
      `export default defineEventHandler(async (e) => {\n${call}\n  return 1;\n});\n`,
    );
  });

  it.each([
    ["more than one call", "  const id = a(1) + b(2);", "  console.log(id);", "  return 1;"],
    ["still read elsewhere", "  const id = e.id;", "  console.log(id);", "  return id;"],
    ["exported", "  export const id = 1;", "  console.log(id);", "  return 1;"],
    ["only a property of the same name", "  const id = 1;", "  console.log(e.id);", "  return 1;"],
  ])("keeps it: %s", (_name, declaration, call, rest) => {
    expect(remove(["export default defineEventHandler((e) => {", declaration, call, rest, "});"])).toContain(declaration);
  });
});

describe("fix: console statements after a switch label", () => {
  const remove = (body: string, calls = ["console.log("]): string =>
    fixTwice(fixServerNoConsoleInHandler, `export default defineEventHandler((t) => {\n${body}\n});\n`, calls).code
      .split("\n").slice(1, -2).join("\n");

  it.each([
    ["default on its own line", 'switch (t) { default:\n console.log("x")\n}', "switch (t) { default:\n}"],
    ["case on the same line", 'switch (t) { case "a": console.log("x"); break; }', 'switch (t) { case "a": break; }'],
    ["case after another case's statements", 'switch (t) {\ncase f(1, 2):\n  a();\ncase B.C:\n  console.log("x");\n  b();\n}', "switch (t) {\ncase f(1, 2):\n  a();\ncase B.C:\n  b();\n}"],
    ["case with a ternary", "switch (t) { case a ? b : c:\n  console.log(t)\n}", "switch (t) { case a ? b : c:\n}"],
  ])("removes it: %s", (_name, source, expected) => {
    expect(remove(source)).toBe(expected);
  });

  it.each([
    ["object key named default", 'const a = { default: console.log("x") }'],
    ["object key", 'const a = { b: console.log("x") }'],
    ["ternary", 'const a = t ? 1 : console.log("x")'],
    ["ternary inside a case", 'switch (t) { case 1: t ? a() : console.log("x")\n}'],
    ["alternate of a case test", 'switch (t) { case a ? b : console.log("x"):\n b() }'],
    ["object in a switch", 'switch (t) { case 1: f({ default: console.log("x") }) }'],
  ])("leaves it alone: %s", (_name, source) => {
    expect(remove(source)).toBe(source);
  });
});

describe("fix: unified diff", () => {
  it("shows only the changed lines with context and correct hunk ranges", () => {
    const original = ["import { a, b } from \"lodash\";", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "xs.sort();"].join("\n");
    const modified = ["import a from \"lodash/a.js\";", "import b from \"lodash/b.js\";", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "xs.sort(); // changed"].join("\n");
    expect(createUnifiedDiff("src/a.ts", original, modified)).toBe(
      [
        "--- a/src/a.ts",
        "+++ b/src/a.ts",
        "@@ -1,4 +1,5 @@",
        "-import { a, b } from \"lodash\";",
        "+import a from \"lodash/a.js\";",
        "+import b from \"lodash/b.js\";",
        " one",
        " two",
        " three",
        "@@ -8,4 +9,4 @@",
        " seven",
        " eight",
        " nine",
        "-xs.sort();",
        "+xs.sort(); // changed",
      ].join("\n"),
    );
  });

  it("returns an empty string when nothing changed", () => {
    expect(createUnifiedDiff("src/index.ts", "content", "content")).toBe("");
  });
});

describe("fix: planFixes and writeFixes", () => {
  const temporaryDirectories: string[] = [];
  const makeProject = (): string => {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vdoc-fix-")));
    temporaryDirectories.push(directory);
    fs.mkdirSync(path.join(directory, "project", "src"), { recursive: true });
    return path.join(directory, "project");
  };
  afterEach(() => {
    for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
  });

  const finding = (filePath: string, line: number, column: number): Diagnostic => ({
    filePath,
    plugin: "vue-doctor",
    rule: "bundle-size/no-full-lodash-import",
    severity: "warning",
    message: "",
    help: "",
    line,
    column,
    category: "Bundle Size",
  });
  const SOURCE = 'import { debounce } from "lodash";\n';

  it("plans a fix only for reported files and writes it atomically", () => {
    const project = makeProject();
    fs.writeFileSync(path.join(project, "src", "a.ts"), SOURCE);
    fs.writeFileSync(path.join(project, "src", "b.ts"), SOURCE);
    const plan = planFixes(project, [finding("src/a.ts", 1, 1)]);
    expect(plan.entries.map((entry) => entry.filePath)).toEqual(["src/a.ts"]);
    const { written } = writeFixes(plan.entries);
    expect(written).toHaveLength(1);
    expect(fs.readFileSync(path.join(project, "src", "a.ts"), "utf8")).toBe('import debounce from "lodash/debounce.js";\n');
    expect(fs.readFileSync(path.join(project, "src", "b.ts"), "utf8")).toBe(SOURCE);
    expect(fs.readdirSync(path.join(project, "src")).sort()).toEqual(["a.ts", "b.ts"]);
  });

  it("never plans a fix for a file outside the project directory", () => {
    const project = makeProject();
    const outside = path.join(path.dirname(project), "outside.ts");
    fs.writeFileSync(outside, SOURCE);
    fs.symlinkSync(outside, path.join(project, "src", "link.ts"));
    const plan = planFixes(project, [finding("../outside.ts", 1, 1), finding("src/link.ts", 1, 1)]);
    expect(plan.entries).toEqual([]);
    expect(plan.skippedFiles.map((file) => file.reason)).toEqual([
      "outside the project directory",
      "outside the project directory",
    ]);
    expect(fs.readFileSync(outside, "utf8")).toBe(SOURCE);
  });

  it("skips a file that changed on disk after it was analysed", () => {
    const project = makeProject();
    const file = path.join(project, "src", "a.ts");
    fs.writeFileSync(file, SOURCE);
    const plan = planFixes(project, [finding("src/a.ts", 1, 1)]);
    fs.writeFileSync(file, `${SOURCE}// edited\n`);
    expect(writeFixes(plan.entries)).toEqual({ written: [], changedOnDisk: [file] });
    expect(fs.readFileSync(file, "utf8")).toBe(`${SOURCE}// edited\n`);
  });
});
