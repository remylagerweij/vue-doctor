# `vue-doctor/performance/no-permanent-will-change`

> Add will-change on animation start and remove on end. Permanent promotion wastes GPU memory

| Property | Value |
|---|---|
| **Category** | Performance |
| **Default Severity** | `warning` |
| **Confidence** | medium |
| **Fixable** | Yes (`--fix`) |
| **Engine** | `oxlint` |
| **Since** | v1.0.0 |
| **Frameworks** | vue, nuxt |
| **Test files** | Not checked ([which files](/guide/configuration#test-files)) |


## Why it matters

Add will-change on animation start and remove on end. Permanent promotion wastes GPU memory

## How to fix

This rule is automatically fixable. Run `npx @remylagerweij/vue-doctor@latest . --fix` to apply the codemod.

## Agent Guidance

Remove the static `will-change`. Apply it just before the animation starts (for example on hover or via a class added in JS) and remove it when the animation ends.

---

*Rule source: [`vue-doctor/performance/no-permanent-will-change`](https://github.com/remylagerweij/vue-doctor)*
