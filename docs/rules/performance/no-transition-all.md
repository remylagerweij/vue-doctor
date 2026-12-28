# `vue-doctor/performance/no-transition-all`

> List specific properties: `transition: "opacity 200ms, transform 200ms"` — or in Tailwind use `transition-colors`, `transition-opacity`, or `transition-transform`

| Property | Value |
|---|---|
| **Category** | Performance |
| **Default Severity** | `warning` |
| **Confidence** | high |
| **Fixable** | Yes (`--fix --unsafe`) |
| **Engine** | `oxlint` |
| **Since** | v1.0.0 |
| **Frameworks** | vue, nuxt |
| **Test files** | Not checked ([which files](/guide/configuration#test-files)) |

## Why it matters

List specific properties: `transition: "opacity 200ms, transform 200ms"` — or in Tailwind use `transition-colors`, `transition-opacity`, or `transition-transform`

## How to fix

This rule is automatically fixable. Run `npx @remylagerweij/vue-doctor@latest . --fix --unsafe` to apply the codemod. It may change edge-case behaviour, so plain `--fix` leaves it alone.

## Agent Guidance

Replace `transition: all` with an explicit property list, for example `transition: opacity 200ms, transform 200ms`, naming only the properties that actually change.

---

*Rule source: [`vue-doctor/performance/no-transition-all`](https://github.com/remylagerweij/vue-doctor)*
