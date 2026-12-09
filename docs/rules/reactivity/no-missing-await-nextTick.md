# `vue-doctor/reactivity/no-missing-await-nextTick`

> Add `await` before `nextTick()` or use `nextTick().then()` to ensure DOM updates are applied

| Property | Value |
|---|---|
| **Category** | Reactivity |
| **Default Severity** | `warning` |
| **Confidence** | medium |
| **Fixable** | Yes (`--fix`) |
| **Engine** | `oxlint` |
| **Since** | v1.0.0 |
| **Frameworks** | vue, nuxt |


## Why it matters

Add `await` before `nextTick()` or use `nextTick().then()` to ensure DOM updates are applied

## How to fix

This rule is automatically fixable. Run `npx @remylagerweij/vue-doctor@latest . --fix` to apply the codemod.

## Agent Guidance

`nextTick()` returns a promise. Add `await` in an async function, or chain `.then()`, before code that reads the updated DOM.

---

*Rule source: [`vue-doctor/reactivity/no-missing-await-nextTick`](https://github.com/remylagerweij/vue-doctor)*
