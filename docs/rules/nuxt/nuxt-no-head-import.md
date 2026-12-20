# `vue-doctor/nuxt/nuxt-no-head-import`

> Use `useHead()` composable or `definePageMeta()` instead of importing head utilities

| Property | Value |
|---|---|
| **Category** | Nuxt |
| **Default Severity** | `warning` |
| **Confidence** | high |
| **Fixable** | Yes (`--fix`) |
| **Engine** | `oxlint` |
| **Since** | v1.0.0 |
| **Frameworks** | nuxt |
| **Test files** | Not checked ([which files](/guide/configuration#test-files)) |


## Why it matters

Use `useHead()` composable or `definePageMeta()` instead of importing head utilities

## How to fix

This rule is automatically fixable. Run `npx @remylagerweij/vue-doctor@latest . --fix` to apply the codemod.

## Agent Guidance

Remove the import from `@vueuse/head` or `@unhead/vue`; Nuxt auto-imports `useHead()` and `useSeoMeta()`, so call them without an import.

---

*Rule source: [`vue-doctor/nuxt/nuxt-no-head-import`](https://github.com/remylagerweij/vue-doctor)*
