# `vue-doctor/performance/js-set-map-lookups`

> Look values up in a `Set` (O(1) instead of O(n)): build it before the loop, or fill it next to an array the loop builds

| Property | Value |
|---|---|
| **Category** | Performance |
| **Default Severity** | `warning` |
| **Confidence** | medium |
| **Fixable** | No |
| **Engine** | `oxlint` |
| **Since** | v1.0.0 |
| **Frameworks** | vue, nuxt |
| **Test files** | Not checked ([which files](/guide/configuration#test-files)) |

## Why it matters

Look values up in a `Set` (O(1) instead of O(n)): build it before the loop, or fill it next to an array the loop builds

## How to fix

Review the finding and update the code according to best practices below.

## Agent Guidance

Convert the array used for `includes`/`indexOf` lookups inside the loop into a `Set` created once before the loop. For a list the loop itself fills (`if (!seen.includes(x)) seen.push(x)`), collect into a `Set` instead, or keep one next to the list. An array created inside the loop is not reported: there is nothing to convert before it. Small constant lists (an array literal of up to 16 elements that is never grown) are not reported: a linear scan over them is as fast as hashing.

---

*Rule source: [`vue-doctor/performance/js-set-map-lookups`](https://github.com/remylagerweij/vue-doctor)*
