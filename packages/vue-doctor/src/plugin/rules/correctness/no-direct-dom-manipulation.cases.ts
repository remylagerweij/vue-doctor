import type { RuleCases } from "../../rule-cases.js";

const cases: RuleCases = {
  valid: [
    {
      name: "checking whether a dialog is open anywhere on the page",
      code: `export function onKeydown(event) {\n  if (document.querySelector('[role="dialog"]')) return;\n  move(event);\n}\n`,
    },
    {
      name: "reading text, an attribute and a size",
      code: `export const title = () => {\n  const text = document.querySelector("h1")?.textContent;\n  const token = document.querySelector('meta[name="csrf"]')?.getAttribute("content");\n  const header = document.getElementById("header");\n  const height = header ? header.getBoundingClientRect().height : 0;\n  return [text, token, height];\n};\n`,
    },
    {
      name: "browser-run component test",
      filename: "app/components/Modal.spec.ts",
      code: `it("traps focus", () => {\n  document.body.innerHTML = "<button id=a></button>";\n  document.getElementById("a").focus();\n});\n`,
    },
    {
      name: "Playwright end-to-end helper",
      filename: "tests/e2e/support/scroll.ts",
      code: `export const readTitle = () => document.querySelector("h1").textContent;\n`,
    },
    {
      name: "template ref instead of document lookup",
      filename: "src/Comp.vue",
      code: `<script setup>\nimport { ref, onMounted } from "vue";\nconst input = ref(null);\nonMounted(() => input.value.focus());\n</script>\n`,
    },
    {
      name: "query scoped to an element, not the document",
      code: `export const firstCell = (table) => table.querySelector("td");\n`,
    },
    {
      name: "document property access and event subscription",
      code: `document.title = "Dashboard";\ndocument.addEventListener("visibilitychange", () => {}, { passive: true });\n`,
    },
    {
      name: "method with a similar name on another object",
      code: `export const el = registry.getElementById("a");\n`,
    },
    {
      name: "programmatic anchor download link and off-screen canvas",
      code: `export const link = document.createElement("a");\nexport const canvas = document.createElement("canvas");\nexport const textarea = document.createElement("textarea");\n`,
    },
    {
      name: "programmatic media, script, style, link and iframe elements",
      code: `export const script = document.createElement("script");\nexport const style = document.createElement("style");\nexport const headLink = document.createElement("link");\nexport const img = document.createElement("img");\nexport const frame = document.createElement("iframe");\nexport const audio = document.createElement("audio");\nexport const video = document.createElement("video");\n`,
    },
  ],
  invalid: [
    {
      name: "changing the element that was looked up",
      count: 3,
      code: `export function open() {\n  document.querySelector(".modal").classList.add("open");\n  document.getElementById("title").textContent = "Hi";\n  document.querySelector("input")?.focus();\n}\n`,
    },
    {
      name: "changing it through a variable",
      code: `export function hide() {\n  const modal = document.querySelector(".modal");\n  if (!modal) return;\n  modal.style.display = "none";\n}\n`,
    },
    {
      name: "getElementById",
      code: `export const el = document.getElementById("app");\n`,
    },
    {
      name: "querySelector",
      code: `export const el = document.querySelector(".modal");\n`,
    },
    {
      name: "createElement",
      code: `export const div = document.createElement("div");\n`,
    },
    {
      name: "createElement with dynamic tag",
      code: `export const make = (tag: string) => document.createElement(tag);\n`,
    },
  ],
};

export default cases;
