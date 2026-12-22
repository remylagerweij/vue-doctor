# `vue-doctor/correctness/no-instance-api-in-async-callback`

> Register hooks and call `provide`/`inject` synchronously in setup; inside the callback, only use what setup already obtained

::: tip Opt-in preview rule
This rule is off by default. Turn it on in `vue-doctor.config.*` with `rules: { "vue-doctor/correctness/no-instance-api-in-async-callback": "warn" }` (the group key `"vue-doctor/correctness/*"` does not turn it on). See [Preview rules](/guide/configuration#preview-rules).
:::

| Property | Value |
|---|---|
| **Category** | Correctness |
| **Default Severity** | `off` |
| **Confidence** | high |
| **Fixable** | No |
| **Engine** | `oxlint` |
| **Since** | v2.4.0 |
| **Frameworks** | vue, nuxt |
| **Test files** | Not checked ([which files](/guide/configuration#test-files)) |

## Why it matters

Register hooks and call `provide`/`inject` synchronously in setup; inside the callback, only use what setup already obtained

## How to fix

Review the finding and update the code according to best practices below.

## Agent Guidance

Callbacks passed to `setTimeout`, `setInterval`, `requestAnimationFrame`, `nextTick`, `.then()/.catch()/.finally()`, `addEventListener` or a (non-immediate) `watch` run after setup has returned, when no component is active. Lifecycle hooks registered there never fire, `provide` does nothing and `inject`, `useRoute()`, `useRouter()` and `useI18n()` return undefined. Call the API synchronously in setup and keep the result (`const route = useRoute()`; `onUnmounted(() => clearTimeout(timer))`), then use that value inside the callback. Hooks called inside another hook's callback (`onMounted(() => onUnmounted(...))`) are fine and not reported.

---

*Rule source: [`vue-doctor/correctness/no-instance-api-in-async-callback`](https://github.com/remylagerweij/vue-doctor)*
