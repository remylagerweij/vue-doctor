# `vue-doctor/nuxt/nuxt-no-a-element`

> Use `<NuxtLink>` — enables client-side navigation and prefetching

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

Use `<NuxtLink>` — enables client-side navigation and prefetching

## How to fix

This rule is automatically fixable. Run `npx @remylagerweij/vue-doctor@latest . --fix` to apply the codemod.

## Agent Guidance

Replace internal `<a href>` links with `<NuxtLink to="...">`; keep plain `<a>` only for external URLs.

---

*Rule source: [`vue-doctor/nuxt/nuxt-no-a-element`](https://github.com/remylagerweij/vue-doctor)*
