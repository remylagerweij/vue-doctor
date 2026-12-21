import { BARREL_INDEX_SUFFIXES } from "../../constants.js";
import { defineRule } from "../../define-rule.js";
import { isTypeOnlyImport } from "../../helpers.js";
import type { EsTreeNode, RuleContext } from "../../types.js";

export default defineRule({
  meta: {
    id: "no-barrel-import",
    category: "Bundle Size",
    defaultSeverity: "warning",
    confidence: "medium",
    frameworks: ["vue", "nuxt"],
    fixable: false,
    skipTestFiles: true,
    since: "1.0.0",
    help: "Import from the direct path: `import { Button } from './components/Button'` instead of `./components`",
    agentGuidance: "Import from the module that defines the symbol, for example `./components/Button`, instead of the folder `index` barrel, so unused exports can be tree-shaken.",
  },
  create: (context: RuleContext) => ({
    ImportDeclaration(node: EsTreeNode) {
      if (isTypeOnlyImport(node)) return;
      const source = node.source?.value;
      if (typeof source !== "string") return;
      if (!source.startsWith(".")) return;
      // `import Card from "./Card/index"` takes one module's default export (a component, a store),
      // not a name re-exported by a barrel.
      const specifiers: EsTreeNode[] = node.specifiers ?? [];
      if (specifiers.length > 0 && specifiers.every((specifier) => specifier.type === "ImportDefaultSpecifier")) return;

      if (BARREL_INDEX_SUFFIXES.some((suffix) => source.endsWith(suffix)) || source.endsWith("/")) {
        context.report({
          node,
          message: `Barrel import from "${source}" — import directly from the source file to improve tree-shaking`,
        });
      }
    },
  }),
});
