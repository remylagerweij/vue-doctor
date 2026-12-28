import type { RuleCases } from "../../rule-cases.js";

const cases: RuleCases = {
  valid: [
    {
      name: "NuxtImg component",
      code: `export const image = () => h(NuxtImg, { src: "/a.png" });\n`,
    },
    {
      name: "resolved NuxtImg component",
      code: `export const image = () => h(resolveComponent("NuxtImg"), { src: "/a.png" });\n`,
    },
    {
      name: "other media element",
      code: `export const video = () => h("video", { src: "/a.mp4" });\n`,
    },
    {
      name: "element name only contains img",
      code: `export const el = () => h("imgmap");\n`,
    },
  ],
  invalid: [
    {
      name: "img with src",
      code: `export const image = () => h("img", { src: "/a.png", alt: "A" });\n`,
    },
    {
      name: "img without props",
      code: `export const image = () => h("img");\n`,
    },
    {
      name: "img inside a render function",
      code: `export default { render() { return h("figure", [h("img", { src: "/b.png" })]); } };\n`,
    },
  ],
  template: {
    valid: [
      { name: "NuxtImg component", filename: "src/Comp.vue", code: `<template>\n<NuxtImg src="/a.png" alt="A" />\n</template>\n` },
      { name: "SVG, which is not optimised", filename: "src/Comp.vue", code: `<template>\n<img src="/logo.svg" alt="Logo">\n</template>\n` },
      { name: "bound SVG source", filename: "src/Comp.vue", code: "<template>\n<img :src=\"`/kit/${name}.svg`\" alt=\"\">\n</template>\n" },
      { name: "OG image template", filename: "src/components/OgImage/Card.takumi.vue", code: `<template>\n<img src="/a.png" alt="">\n</template>\n` },
      { name: "inline data image", filename: "src/Comp.vue", code: `<template>\n<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">\n</template>\n` },
    ],
    invalid: [
      { name: "img tag", filename: "src/Comp.vue", code: `<template>\n<img src="/a.png" alt="A">\n</template>\n` },
      { name: "img with a bound source", filename: "src/Comp.vue", code: `<template>\n<div><img :src="photo" alt="A"></div>\n</template>\n` },
      { name: "one report per img", count: 2, filename: "src/Comp.vue", code: `<template>\n<div><img src="/a.jpg" alt="A"><img src="/b.webp" alt="B"></div>\n</template>\n` },
    ],
  },
};

export default cases;
