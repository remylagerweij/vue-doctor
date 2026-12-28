import { defineRule } from "../../define-rule.js";
import { getStaticKeyName } from "../../helpers.js";
import type { EsTreeNode, RuleContext } from "../../types.js";

/** The `useHead` keys `useSeoMeta` covers; with any other (`link`, `script`, `htmlAttrs`) the call has to stay. */
const SEO_META_KEYS = new Set(["title", "titleTemplate", "meta"]);

/** `{ name: "description", content: x }`: a tag with a literal name, which has a `useSeoMeta` key. */
const isNamedMetaTag = (element: EsTreeNode | null): boolean =>
  element?.type === "ObjectExpression" &&
  element.properties.some(
    (property: EsTreeNode) =>
      property.type === "Property" &&
      ["name", "property"].includes(getStaticKeyName(property) ?? "") &&
      property.value?.type === "Literal" &&
      typeof property.value.value === "string",
  );

export default defineRule({
  meta: {
    id: "nuxt-require-seo-meta",
    category: "Nuxt",
    defaultSeverity: "warning",
    confidence: "medium",
    frameworks: ["nuxt"],
    fixable: false,
    skipTestFiles: true,
    since: "1.0.0",
    help: "Use `useSeoMeta({ title, description })` instead of passing `meta` tags to `useHead()`",
    agentGuidance: "Replace `useHead({ meta: [...] })` with `useSeoMeta({ title, description, ogTitle, ... })` for type-safe SEO tags. Calls that also set `link`, `script` or attributes, and meta arrays built at runtime, are not reported: `useSeoMeta` cannot express them.",
  },
  create: (context: RuleContext) => ({
    CallExpression(node: EsTreeNode) {
      if (
        node.callee?.type === "Identifier" &&
        node.callee.name === "useHead"
      ) {
        const arg = node.arguments?.[0];
        if (arg?.type !== "ObjectExpression") return;

        const properties: EsTreeNode[] = arg.properties ?? [];
        const keys = properties.map((property) => (property.type === "Property" ? getStaticKeyName(property) : null));
        if (keys.some((key) => key === null || !SEO_META_KEYS.has(key))) return;
        const meta = properties[keys.indexOf("meta")]?.value;
        const hasMeta = meta?.type === "ArrayExpression" && meta.elements.length > 0 && meta.elements.every(isNamedMetaTag);

        if (hasMeta) {
          context.report({
            node,
            message: "useHead() with meta tags — prefer useSeoMeta() for type-safe SEO meta management",
          });
        }
      }
    },
  }),
});
