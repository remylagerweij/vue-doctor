import { defineRule } from "../../define-rule.js";
import type { EsTreeNode, RuleContext } from "../../types.js";

const DOM_METHODS = new Set([
  "getElementById",
  "getElementsByClassName",
  "getElementsByTagName",
  "querySelector",
  "querySelectorAll",
  "createElement",
]);

/** Elements commonly constructed imperatively in JS (downloads, off-screen canvas, script/style/meta injection, clipboard). */
const PROGRAMMATIC_ELEMENTS = new Set([
  "a",
  "canvas",
  "textarea",
  "script",
  "style",
  "link",
  "meta",
  "img",
  "iframe",
  "audio",
  "video",
]);

const getStaticString = (node: EsTreeNode | undefined): string | null => {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value?.cooked ?? null;
  }
  return null;
};

export default defineRule({
  meta: {
    id: "no-direct-dom-manipulation",
    category: "Correctness",
    defaultSeverity: "warning",
    confidence: "medium",
    frameworks: ["vue", "nuxt"],
    fixable: false,
    skipTestFiles: true,
    since: "1.0.0",
    help: "Use template refs: `const el = ref<HTMLElement>()` with `ref=\"el\"` instead of `document.querySelector()`",
    agentGuidance: "Use a template ref (`const el = ref<HTMLElement | null>(null)` with `ref=\"el\"`) and access `el.value` after mount instead of `document.querySelector`.",
  },
  create: (context: RuleContext) => ({
    CallExpression(node: EsTreeNode) {
      if (node.callee?.type !== "MemberExpression") return;

      const objectName =
        node.callee.object?.type === "Identifier" ? node.callee.object.name : null;
      if (objectName !== "document") return;

      const methodName =
        node.callee.property?.type === "Identifier" ? node.callee.property.name : null;

      if (!methodName || !DOM_METHODS.has(methodName)) return;

      if (methodName === "createElement") {
        const tag = getStaticString(node.arguments?.[0]);
        if (tag && PROGRAMMATIC_ELEMENTS.has(tag.toLowerCase())) return;
      }

      context.report({
        node,
        message: `document.${methodName}() — use template refs instead of direct DOM manipulation in Vue`,
      });
    },
  }),
});
