import { isComponentSetup } from "../../composition-api.js";
import { getFilename, isFunctionNode } from "../../helpers.js";
import { defineRule } from "../../define-rule.js";
import type { EsTreeNode, RuleContext } from "../../types.js";

/**
 * What binds `this` at `node`: the nearest non-arrow function, a class field or static block (`this` is
 * the instance or the class there), or `null` at module level.
 */
const findThisOwner = (node: EsTreeNode): EsTreeNode | null => {
  let child = node;
  for (let current = node.parent; current; child = current, current = current.parent) {
    if (current.type === "StaticBlock") return current;
    if ((current.type === "PropertyDefinition" || current.type === "AccessorProperty") && current.value === child) return current;
    if (isFunctionNode(current) && current.type !== "ArrowFunctionExpression") return current;
  }
  return null;
};

/** A default export is a syntax error in `<script setup>`, so a block that has one is a plain `<script>`. */
const hasDefaultExport = (program: EsTreeNode): boolean =>
  (program.body ?? []).some((statement: EsTreeNode) => statement.type === "ExportDefaultDeclaration");

export default defineRule({
  meta: {
    id: "no-this-in-setup",
    category: "Correctness",
    defaultSeverity: "error",
    confidence: "high",
    frameworks: ["vue", "nuxt"],
    fixable: false,
    since: "1.0.0",
    help: "Use refs, props and composables instead of `this` in `<script setup>`",
    agentGuidance: "`this` does not exist in `<script setup>` or inside `setup()`. Use the refs, props and composables returned/declared in the setup scope instead.",
  },
  create: (context: RuleContext) => {
    let isScriptSetup = false;
    return {
      Program(node: EsTreeNode) {
        isScriptSetup = getFilename(context).endsWith(".vue") && !hasDefaultExport(node);
      },
      ThisExpression(node: EsTreeNode) {
        // Arrow functions inherit `this`, every other function binds its own (Options API
        // methods, computed getters, ...), so only the nearest binding matters.
        const owner = findThisOwner(node);
        if (owner === null ? !isScriptSetup : !isComponentSetup(owner, getFilename(context))) return;

        context.report({
          node,
          message: '"this" is not available in <script setup> or setup() — use refs and composables instead',
        });
      },
    };
  },
});
