import { defineRule } from "../../define-rule.js";
import type { EsTreeNode, RuleContext } from "../../types.js";
import { isMemberProperty } from "./helpers.js";

/** `(a, b) => a - b` → "ascending", `(a, b) => b - a` → "descending"; any other comparator, or none, → `null`. */
const numericOrder = (sortCall: EsTreeNode): "ascending" | "descending" | null => {
  const comparator = sortCall.arguments?.[0];
  if (comparator?.type !== "ArrowFunctionExpression" && comparator?.type !== "FunctionExpression") return null;
  const [first, second] = comparator.params ?? [];
  if (first?.type !== "Identifier" || second?.type !== "Identifier") return null;
  const [statement] = comparator.body?.type === "BlockStatement" ? comparator.body.body : [];
  const result = statement?.type === "ReturnStatement" ? statement.argument : comparator.body;
  if (result?.type !== "BinaryExpression" || result.operator !== "-") return null;
  if (result.left.type !== "Identifier" || result.right.type !== "Identifier") return null;
  if (result.left.name === first.name && result.right.name === second.name) return "ascending";
  if (result.left.name === second.name && result.right.name === first.name) return "descending";
  return null;
};

export default defineRule({
  meta: {
    id: "js-min-max-loop",
    category: "Performance",
    defaultSeverity: "warning",
    confidence: "medium",
    frameworks: ["vue", "nuxt"],
    fixable: false,
    skipTestFiles: true,
    since: "1.0.0",
    help: "Use `Math.min(...array)` or `Math.max(...array)` — O(n) instead of O(n log n) with sort",
    agentGuidance: "Do not sort a whole array just to read the smallest or largest item. Use `Math.min(...values)`/`Math.max(...values)` or a single reduce pass. Only numeric sorts are reported: `sort()` without a comparator compares as text (`[10, 9].sort()[0]` is 10), and a comparator on a property returns an object, so `Math.min` cannot replace either. On an empty array `Math.min()` gives `Infinity` instead of `undefined`.",
  },
  create: (context: RuleContext) => ({
    MemberExpression(node: EsTreeNode) {
      if (!node.computed) return;

      const object = node.object;
      if (object?.type !== "CallExpression" || !isMemberProperty(object.callee, "sort")) return;

      const isFirstElement = node.property?.type === "Literal" && node.property.value === 0;
      const isLastElement =
        node.property?.type === "BinaryExpression" &&
        node.property.operator === "-" &&
        isMemberProperty(node.property.left, "length") &&
        node.property.right?.type === "Literal" &&
        node.property.right.value === 1;

      if (!isFirstElement && !isLastElement) return;
      const order = numericOrder(object);
      if (!order) return;
      const targetFunction = isFirstElement === (order === "ascending") ? "min" : "max";
      context.report({
        node,
        message: `Sorting a whole array to read its ${targetFunction === "min" ? "smallest" : "largest"} number — use Math.${targetFunction}(...array) instead (O(n) vs O(n log n))`,
      });
    },
  }),
});
