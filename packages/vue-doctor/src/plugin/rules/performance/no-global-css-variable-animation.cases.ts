import type { RuleCases } from "../../rule-cases.js";

const cases: RuleCases = {
  valid: [
    {
      name: "one-shot FLIP offset on the element itself",
      code: `export const move = (el, y) => el.style.setProperty("--scroll-y", y + "px");\n`,
    },
    {
      name: "runtime name on an element",
      code: `export const apply = (el, name, value) => el.style.setProperty(name, value);\n`,
    },
    {
      name: "reactive style binding instead of the DOM API",
      filename: "src/Comp.vue",
      code: `<script setup>\nconst style = computed(() => ({ "--progress": progress.value }));\n</script>\n`,
    },
    {
      name: "setProperty for a regular CSS property, not a variable",
      code: `export const mark = (el) => el.style.setProperty("color", "red");\n`,
    },
    {
      name: "removing and reading a custom property",
      code: `el.style.removeProperty("--x");\nexport const x = getComputedStyle(el).getPropertyValue("--x");\n`,
    },
    {
      name: "setProperty on a non-CSS object",
      code: `export const copy = (descriptor) => descriptor.setProperty("name", "a");\n`,
    },
  ],
  invalid: [
    {
      name: "custom property set on body every frame",
      code: `const tick = (y) => { document.body.style.setProperty("--scroll-y", y + "px"); requestAnimationFrame(tick); };\n`,
    },
    {
      name: "root element behind a constant",
      code: `const root = document.documentElement;\nexport const move = (y) => root.style.setProperty("--y", y);\n`,
    },
    {
      name: "root style behind a constant, name only known at runtime",
      code: `const style = window.document.documentElement.style;\nexport const apply = (name, value) => style.setProperty(name, value);\n`,
    },
    {
      name: "custom property set on the root element",
      code: `export const theme = (hue) => document.documentElement.style.setProperty("--hue", hue);\n`,
    },
  ],
};

export default cases;
