# `vue-doctor/performance/js-hoist-regexp`

> Hoist a `new RegExp()` whose pattern does not change out of the loop so it is compiled once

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

Hoist a `new RegExp()` whose pattern does not change out of the loop so it is compiled once

## How to fix

This rule is automatically fixable. Run `npx @remylagerweij/vue-doctor@latest . --fix` to apply the codemod.

## Agent Guidance

Only reported when every argument is a literal or a value that does not change inside the loop. Move the `new RegExp(...)` above the loop, or to a module-level constant when its arguments are all literals. A pattern built from the loop variable cannot be hoisted and is not reported.

---

*Rule source: [`vue-doctor/performance/js-hoist-regexp`](https://github.com/remylagerweij/vue-doctor)*
