import type { RuleCases } from "../../rule-cases.js";

const cases: RuleCases = {
  valid: [
    {
      name: "meta next to a canonical link, which useSeoMeta cannot set",
      code: `useHead({ meta: [{ name: "robots", content: "noindex" }], link: [{ rel: "canonical", href: url }] });\n`,
    },
    {
      name: "meta next to a JSON-LD script",
      code: `useHead({ title: "Home", meta: [{ name: "description", content: "x" }], script: [{ type: "application/ld+json", innerHTML: json }] });\n`,
    },
    {
      name: "meta array built at runtime",
      code: `useHead({ meta: tags.map((tag) => ({ name: tag.name, content: tag.value })) });\n`,
    },
    {
      name: "meta array with a spread or a dynamic name",
      code: `useHead({ meta: [...shared, { name: key, content: "x" }] });\n`,
    },
    {
      name: "useSeoMeta",
      code: `useSeoMeta({ title: "Home", description: "Welcome" });\n`,
    },
    {
      name: "useHead with title and link only",
      code: `useHead({ title: "Home", link: [{ rel: "icon", href: "/favicon.ico" }] });\n`,
    },
    {
      name: "useHead with html attributes and a script",
      code: `useHead({ htmlAttrs: { lang: "en" }, script: [{ innerHTML: "1" }] });\n`,
    },
    {
      name: "useHead fed by a computed value cannot be analysed",
      code: `useHead(computed(() => ({ meta: [{ name: "a", content: b.value }] })));\n`,
    },
  ],
  invalid: [
    {
      name: "literal tag names with dynamic content",
      code: `useHead({ meta: [{ name: "description", content: () => description.value }] });\n`,
    },
    {
      name: "useHead with a meta array",
      code: `useHead({ meta: [{ name: "description", content: "Welcome" }] });\n`,
    },
    {
      name: "meta alongside other keys",
      code: `useHead({ title: "Home", meta: [{ property: "og:title", content: "Home" }] });\n`,
    },
    {
      name: "meta inside script setup",
      filename: "src/pages/index.vue",
      code: `<script setup>\nuseHead({ meta: [{ name: "robots", content: "noindex" }] });\n</script>\n`,
    },
  ],
};

export default cases;
