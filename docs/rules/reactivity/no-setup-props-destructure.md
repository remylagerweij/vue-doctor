# `vue-doctor/reactivity/no-setup-props-destructure`

> Keep `props` whole in `setup(props)` and read `props.x` where it is used, or use `toRefs(props)` / `toRef(props, 'x')`

::: tip Opt-in preview rule
This rule is off by default. Turn it on in `vue-doctor.config.*` with `rules: { "vue-doctor/reactivity/no-setup-props-destructure": "warn" }` (the group key `"vue-doctor/reactivity/*"` does not turn it on). See [Preview rules](/guide/configuration#preview-rules).
:::

| Property | Value |
|---|---|
| **Category** | Reactivity |
| **Default Severity** | `off` |
| **Confidence** | medium |
| **Fixable** | No |
| **Engine** | `oxlint` |
| **Since** | v2.4.0 |
| **Frameworks** | vue, nuxt |
| **Test files** | Not checked ([which files](/guide/configuration#test-files)) |

## Why it matters

Keep `props` whole in `setup(props)` and read `props.x` where it is used, or use `toRefs(props)` / `toRef(props, 'x')`

## How to fix

Review the finding and update the code according to best practices below.

## Agent Guidance

In a `setup(props)` function (Options-style component, `defineComponent({ setup })`) `props` is a reactive object. Destructuring it, in the parameter list (`setup({ title })`) or in the setup body (`const { title } = props`), copies the values once: computed properties, watchers and the template never see later prop changes. Use `props.title` where the value is read, or `const { title } = toRefs(props)` and `title.value`. In `<script setup>` the same goes for `const props = defineProps()` followed by `const { title } = props`; destructuring the `defineProps()` call itself is reactive since Vue 3.5 and is not reported. Destructuring inside a nested function (a computed getter, a watcher, a handler) re-reads the props each time and is fine. `initialX` / `defaultX` props, seeds copied once on purpose, are not reported.

---

*Rule source: [`vue-doctor/reactivity/no-setup-props-destructure`](https://github.com/remylagerweij/vue-doctor)*
