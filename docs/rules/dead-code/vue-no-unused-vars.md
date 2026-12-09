# `vue/no-unused-vars`

> Remove the unused variable or prefix with `_` to indicate intentional

| Property | Value |
|---|---|
| **Category** | Dead Code |
| **Default Severity** | `warning` |
| **Confidence** | high |
| **Fixable** | Yes (`--fix`) |
| **Engine** | `eslint-template` |
| **Since** | v1.0.0 |
| **Frameworks** | vue, nuxt |


## Why it matters

Remove the unused variable or prefix with `_` to indicate intentional

## How to fix

This rule is automatically fixable. Run `npx @remylagerweij/vue-doctor@latest . --fix` to apply the codemod.

## Agent Guidance

Remove the unused `v-for`/slot-scope variable, or prefix it with an underscore if the position is required.

---

*Rule source: [`vue/no-unused-vars`](https://github.com/remylagerweij/vue-doctor)*
