import { defineRule } from "../../define-rule.js";
import type { EsTreeNode, RuleContext } from "../../types.js";

const memberName = (node: EsTreeNode | null | undefined): string | null =>
  node?.type === "MemberExpression" && !node.computed && node.property?.type === "Identifier" ? node.property.name : null;

/** `document.documentElement`, `document.body`, `window.document.body`. */
const isRootElement = (node: EsTreeNode | null | undefined): boolean => {
  const name = memberName(node);
  if (name !== "documentElement" && name !== "body") return false;
  const owner = node!.object;
  return (owner?.type === "Identifier" && owner.name === "document") || memberName(owner) === "document";
};

export default defineRule({
  meta: {
    id: "no-global-css-variable-animation",
    category: "Performance",
    defaultSeverity: "warning",
    confidence: "medium",
    frameworks: ["vue", "nuxt"],
    fixable: false,
    skipTestFiles: true,
    since: "1.0.0",
    help: "Set the variable on the nearest element instead of a parent, or use `@property` with `inherits: false`",
    agentGuidance: "Do not animate a CSS variable on `:root`/`body`; every dependent element restyles each frame. Set the variable on the nearest element that uses it, or register it with `@property` and `inherits: false`. Only the document root and body are reported; a variable set on the element that uses it is the recommended form.",
  },
  create: (context: RuleContext) => {
    // `const root = document.documentElement`, `const style = root.style`
    const rootNames = new Set<string>();
    const rootStyleNames = new Set<string>();
    const isRoot = (node: EsTreeNode | null | undefined): boolean =>
      isRootElement(node) || (node?.type === "Identifier" && rootNames.has(node.name));
    const isRootStyle = (node: EsTreeNode | null | undefined): boolean =>
      (memberName(node) === "style" && isRoot(node!.object)) || (node?.type === "Identifier" && rootStyleNames.has(node.name));

    return {
    VariableDeclarator(node: EsTreeNode) {
      if (node.id?.type !== "Identifier" || node.parent?.kind !== "const") return;
      if (isRoot(node.init)) rootNames.add(node.id.name);
      else if (isRootStyle(node.init)) rootStyleNames.add(node.id.name);
    },
    CallExpression(node: EsTreeNode) {
      if (
        node.callee?.type === "MemberExpression" &&
        node.callee.property?.type === "Identifier" &&
        node.callee.property.name === "setProperty" &&
        isRootStyle(node.callee.object)
      ) {
        // `style.setProperty("color", ...)` sets a regular property; only custom properties
        // (`--name`, or a name only known at runtime) are the concern.
        const name = node.arguments?.[0];
        if (name?.type === "Literal" && typeof name.value === "string" && !name.value.startsWith("--")) return;
        context.report({
          node,
          message: "Setting a CSS variable on the root element restyles every element that inherits it, on each change — set it on the nearest element that uses it, or register it with `@property` and `inherits: false`",
        });
      }
    },
    };
  },
});
