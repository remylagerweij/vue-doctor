# `vue-doctor/server/server-no-console-in-handler`

> Remove debug `console.log/debug/trace` calls from request handlers; they flood production logs and can leak request data

| Property | Value |
|---|---|
| **Category** | Server |
| **Default Severity** | `warning` |
| **Confidence** | medium |
| **Fixable** | Yes (`--fix --unsafe`) |
| **Engine** | `oxlint` |
| **Since** | v1.0.0 |
| **Frameworks** | nuxt, nitro |
| **Test files** | Not checked ([which files](/guide/configuration#test-files)) |

## Why it matters

Remove debug `console.log/debug/trace` calls from request handlers; they flood production logs and can leak request data

## How to fix

This rule is automatically fixable. Run `npx @remylagerweij/vue-doctor@latest . --fix --unsafe` to apply the codemod. It may change edge-case behaviour, so plain `--fix` leaves it alone.

## Agent Guidance

Delete leftover `console.log`, `console.debug` and `console.trace` calls in `server/api`, `server/routes` and `server/middleware` handlers, especially ones that print request data, user ids, emails or addresses (PII). If the message reports a degraded path or a failure someone must act on, keep it as `console.warn` or `console.error` with a fixed prefix and no personal data. Do not add a logging library just for this.

---

*Rule source: [`vue-doctor/server/server-no-console-in-handler`](https://github.com/remylagerweij/vue-doctor)*
