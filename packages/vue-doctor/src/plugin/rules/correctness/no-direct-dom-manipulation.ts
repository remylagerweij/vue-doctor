import { defineRule } from "../../define-rule.js";
import { isFunctionNode, walkAst } from "../../helpers.js";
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

const TRANSPARENT_PARENTS = new Set(["ChainExpression", "TSAsExpression", "TSNonNullExpression", "TSSatisfiesExpression", "TSTypeAssertion"]);
/** Element methods that only read. */
const READING_METHODS = new Set([
  "getAttribute", "getAttributeNames", "hasAttribute", "getBoundingClientRect", "getClientRects", "matches", "contains", "checkVisibility", "hasChildNodes", "compareDocumentPosition",
]);
/** Members through which an element is still reached, so what is done with them decides. */
const ELEMENT_MEMBERS = new Set([
  "style", "classList", "dataset", "attributes", "parentElement", "parentNode", "children", "childNodes", "firstElementChild", "lastElementChild", "nextElementSibling", "previousElementSibling", "firstChild", "lastChild", "shadowRoot", "contentDocument", "contentWindow", "querySelector", "querySelectorAll", "closest", "item",
]);
const COMPARISONS = new Set(["==", "!=", "===", "!==", "instanceof", "in"]);

/** Whether every use of a local variable only reads the element it holds. */
const isReadOnlyVariable = (declarator: EsTreeNode): boolean => {
  if (declarator.id?.type !== "Identifier" || declarator.parent?.kind !== "const") return false;
  let scope: EsTreeNode | undefined = declarator.parent;
  while (scope && !isFunctionNode(scope)) scope = scope.parent;
  if (!scope) return false;
  const uses: EsTreeNode[] = [];
  walkAst(scope, (node) => {
    if (node.type !== "Identifier" || node.name !== declarator.id.name || node === declarator.id) return;
    const parent = node.parent;
    const isName = (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) || (parent?.type === "Property" && parent.key === node && !parent.shorthand);
    if (!isName) uses.push(node);
  });
  return uses.every(isOnlyRead);
};

/** `if (document.querySelector("dialog"))`, `document.querySelector("h1")?.textContent`: nothing is changed, and no ref can replace a page-wide lookup. */
const isOnlyRead = (node: EsTreeNode): boolean => {
  const parent = node.parent;
  if (!parent) return false;
  if (TRANSPARENT_PARENTS.has(parent.type)) return isOnlyRead(parent);
  switch (parent.type) {
    case "IfStatement":
    case "WhileStatement":
    case "DoWhileStatement":
    case "ForStatement":
      return true;
    case "ConditionalExpression":
      return parent.test === node || isOnlyRead(parent);
    case "LogicalExpression":
      return isOnlyRead(parent);
    case "UnaryExpression":
      return parent.operator === "!" || parent.operator === "typeof";
    case "BinaryExpression":
      return COMPARISONS.has(parent.operator);
    case "CallExpression":
      return parent.callee.type === "Identifier" && parent.callee.name === "Boolean";
    case "VariableDeclarator":
      return isReadOnlyVariable(parent);
    case "MemberExpression": {
      if (parent.object !== node || parent.computed) return false;
      const name: string = parent.property?.name;
      const use = parent.parent;
      if (use?.type === "CallExpression" && use.callee === parent) return READING_METHODS.has(name) || (ELEMENT_MEMBERS.has(name) && isOnlyRead(use));
      if (ELEMENT_MEMBERS.has(name)) return isOnlyRead(parent);
      if (use?.type === "AssignmentExpression" && use.left === parent) return false;
      return use?.type !== "UpdateExpression" && !(use?.type === "UnaryExpression" && use.operator === "delete");
    }
    default:
      return false;
  }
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
    agentGuidance: "Use a template ref (`const el = ref<HTMLElement | null>(null)` with `ref=\"el\"`) and access `el.value` after mount instead of `document.querySelector`. Lookups that only read (`if (document.querySelector(\"[role=dialog]\"))`, `document.querySelector(\"h1\")?.textContent`) are not reported.",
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

      if (methodName !== "createElement" && isOnlyRead(node)) return;

      context.report({
        node,
        message: `document.${methodName}() — use template refs instead of direct DOM manipulation in Vue`,
      });
    },
  }),
});
