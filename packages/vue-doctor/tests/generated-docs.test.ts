import fs from "node:fs";
import path from "node:path";
import { createJiti } from "jiti";
import { describe, expect, it } from "vitest";
import { configSchema } from "../src/config/schema.js";
import { CODEMODS } from "../src/fix/codemods.js";
import { resolveOptedInRules } from "../src/config/rule-options.js";
import { RULE_REGISTRY, getCanonicalRuleId } from "../src/plugin/registry.js";

const DOCS = path.resolve(import.meta.dirname, "../../../docs");
const readPage = (canonicalId: string): string => {
  const [, category, rule] = canonicalId.split("/");
  return fs.readFileSync(path.join(DOCS, "rules", category, `${rule}.md`), "utf8");
};
const previews = RULE_REGISTRY.filter((meta) => meta.defaultSeverity === "off" && getCanonicalRuleId(meta).startsWith("vue-doctor/"));

describe("generated docs", () => {
  it("the config reference example is a valid config", async () => {
    const [, example] = /```typescript\n([\s\S]*?)```/.exec(fs.readFileSync(path.join(DOCS, "reference/config.md"), "utf8"))!;
    const source = example.replace(/^import .*$/m, "const defineConfig = (config) => config;");
    const config = (await createJiti(import.meta.url).evalModule(source, { filename: path.join(DOCS, "example.ts") })) as { default: unknown };
    expect(configSchema.safeParse(config.default).error?.issues).toBeUndefined();
  });

  it.each(previews.map(getCanonicalRuleId))("%s: one tip, which says what a group key really does", (canonicalId) => {
    const page = readPage(canonicalId);
    expect(page.match(/^::: tip/gm)).toHaveLength(1);
    const groupKey = `${canonicalId.slice(0, canonicalId.lastIndexOf("/"))}/*`;
    const enabled = resolveOptedInRules({ rules: { [groupKey]: "warn" } }).has(canonicalId.slice(canonicalId.lastIndexOf("/") + 1));
    expect(page).toContain(enabled ? `the whole category with \`"${groupKey}": "warn"\`` : `the group key \`"${groupKey}"\` does not turn it on`);
  });

  it.each([...CODEMODS].filter(([id]) => id.startsWith("vue-doctor/")))("%s: names the flags its codemod needs", (canonicalId, { safety }) => {
    expect(readPage(canonicalId)).toContain(safety === "unsafe" ? "Yes (`--fix --unsafe`)" : "Yes (`--fix`)");
  });
});
