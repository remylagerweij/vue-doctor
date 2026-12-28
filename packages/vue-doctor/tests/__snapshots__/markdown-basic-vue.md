## 🩺 Vue Doctor: 🔴 **41/100** (Critical)

3 errors · 61 warnings

| Category | Score | Errors | Warnings |
| --- | ---: | ---: | ---: |
| Performance | 🟡 79 | 0 | 24 |
| Correctness | 🟡 86 | 2 | 13 |
| Reactivity | 🟢 91 | 0 | 10 |
| Security | 🟢 94 | 1 | 4 |
| Bundle Size | 🟢 96 | 0 | 4 |
| Ecosystem | 🟢 96 | 0 | 4 |
| Architecture | 🟢 98 | 0 | 2 |

**Biggest improvements**

- Fixing [`vue-doctor/correctness/no-direct-dom-manipulation`](https://remylagerweij.github.io/vue-doctor/rules/correctness/no-direct-dom-manipulation) gains **+2**
- Fixing [`vue-doctor/correctness/no-this-in-setup`](https://remylagerweij.github.io/vue-doctor/rules/correctness/no-this-in-setup) gains **+2**
- Fixing [`vue-doctor/performance/js-tosorted-immutable`](https://remylagerweij.github.io/vue-doctor/rules/performance/js-tosorted-immutable) gains **+2**

---

### 🔴 [`vue-doctor/correctness/no-this-in-setup`](https://remylagerweij.github.io/vue-doctor/rules/correctness/no-this-in-setup) (1)

Use refs, props and composables instead of \`this\` in \`&lt;script setup&gt;\`

- `correctness-issues.vue:8`: "this" is not available in &lt;script setup&gt; or setup\(\) — use refs and composables instead

### 🔴 [`vue-doctor/security/no-eval`](https://remylagerweij.github.io/vue-doctor/rules/security/no-eval) (1)

Replace \`eval\(\)\` with a safe alternative: \`JSON.parse\(\)\` for data, or a lookup table of functions for dynamic behaviour

- `security-issues.vue:6`: eval\(\) is a security risk — use safer alternatives

### 🔴 [`vue/require-v-for-key`](https://remylagerweij.github.io/vue-doctor/rules/correctness/vue-require-v-for-key) (1)

Add a unique \`:key\` attribute to every \`v-for\` iteration element

- `template-issues.vue:12`: Elements in iteration expect to have 'v-bind:key' directives.

### ⚠️ [`vue-doctor/correctness/no-direct-dom-manipulation`](https://remylagerweij.github.io/vue-doctor/rules/correctness/no-direct-dom-manipulation) (3)

Use template refs: \`const el = ref&lt;HTMLElement&gt;\(\)\` with \`ref="el"\` instead of \`document.querySelector\(\)\`

- `correctness-issues.vue:26`: document.querySelector\(\) — use template refs instead of direct DOM manipulation in Vue
- `js-perf-issues.ts:37`: document.createElement\(\) — use template refs instead of direct DOM manipulation in Vue
- `js-perf-issues.vue:30`: document.createElement\(\) — use template refs instead of direct DOM manipulation in Vue

### ⚠️ [`vue-doctor/correctness/prefer-defineProps-destructure`](https://remylagerweij.github.io/vue-doctor/rules/correctness/prefer-defineProps-destructure) (3)

Destructure props with native defaults: \`const { title, size = "md" } = defineProps&lt;Props&gt;\(\)\` \(Vue 3.5+\)

- `correctness-issues.vue:20`: const props = defineProps\(\) is only read as \`props.x\` — destructure it: const { x, y = default } = defineProps\(\)
- `correctness-issues.vue:23`: const p2 = defineProps\(\) is only read as \`p2.x\` — destructure it: const { x, y = default } = defineProps\(\)
- `reactivity-issues.vue:4`: const props = defineProps&lt;…&gt;\(\) is only read as \`props.x\` — destructure it: const { x, y = default } = defineProps&lt;…&gt;\(\)

### ⚠️ [`vue-doctor/performance/js-tosorted-immutable`](https://remylagerweij.github.io/vue-doctor/rules/performance/js-tosorted-immutable) (3)

Use \`array.toSorted\(\)\` instead of \`\[...array\].sort\(\)\`: same cost, clearer intent. Requires an ES2023 build target

- `architecture-issues.vue:22`: \[...array\].sort\(\) — array.toSorted\(\) states the copy-and-sort intent directly \(ES2023\)
- `js-perf-issues.ts:17`: \[...array\].sort\(\) — array.toSorted\(\) states the copy-and-sort intent directly \(ES2023\)
- `js-perf-issues.vue:9`: \[...array\].sort\(\) — array.toSorted\(\) states the copy-and-sort intent directly \(ES2023\)

### ⚠️ [`vue-doctor/correctness/no-prevent-default`](https://remylagerweij.github.io/vue-doctor/rules/correctness/no-prevent-default) (2)

Use Vue's \`.prevent\` modifier: \`@​submit.prevent\` instead of calling \`event.preventDefault\(\)\`

- `architecture-issues.vue:71`: event.preventDefault\(\) — use Vue's .prevent modifier \(@​submit.prevent\) for cleaner code
- `correctness-issues.vue:33`: event.preventDefault\(\) — use Vue's .prevent modifier \(@​submit.prevent\) for cleaner code

### ⚠️ [`vue-doctor/correctness/require-defineprops-types`](https://remylagerweij.github.io/vue-doctor/rules/correctness/require-defineprops-types) (2)

Declare props with a type argument: \`defineProps&lt;{ title: string }&gt;\(\)\`

- `correctness-issues.vue:20`: defineProps\(\) without type parameter — use defineProps&lt;{ prop: Type }&gt;\(\) for type safety
- `correctness-issues.vue:23`: defineProps\(\) without type parameter — use defineProps&lt;{ prop: Type }&gt;\(\) for type safety

### ⚠️ [`vue-doctor/performance/js-cache-storage`](https://remylagerweij.github.io/vue-doctor/rules/performance/js-cache-storage) (2)

Cache \`localStorage.getItem\(\)\` result in a variable to avoid redundant reads

- `js-perf-issues.ts:52`: localStorage.getItem\("key"\) called multiple times — cache the result in a variable
- `js-perf-issues.vue:27`: localStorage.getItem\("token"\) called multiple times — cache the result in a variable

### ⚠️ [`vue-doctor/performance/js-early-exit`](https://remylagerweij.github.io/vue-doctor/rules/performance/js-early-exit) (2)

Use early returns to flatten deeply nested conditions for better readability

- `js-perf-issues.ts:57`: 4 levels of nested if statements — use early returns to flatten
- `js-perf-issues.vue:13`: 4 levels of nested if statements — use early returns to flatten

### ⚠️ [`vue-doctor/performance/js-min-max-loop`](https://remylagerweij.github.io/vue-doctor/rules/performance/js-min-max-loop) (2)

Use \`Math.min\(...array\)\` or \`Math.max\(...array\)\` — O\(n\) instead of O\(n log n\) with sort

- `js-perf-issues.ts:26`: Sorting a whole array to read its smallest number — use Math.min\(...array\) instead \(O\(n\) vs O\(n log n\)\)
- `js-perf-issues.ts:27`: Sorting a whole array to read its largest number — use Math.max\(...array\) instead \(O\(n\) vs O\(n log n\)\)

### ⚠️ [`vue-doctor/performance/no-deep-watch`](https://remylagerweij.github.io/vue-doctor/rules/performance/no-deep-watch) (2)

Watch the specific properties you need \(\`\(\) =&gt; state.user.name\`\), limit the traversal with \`deep: 1\` \(Vue 3.5+\), or drop \`deep\` when the source is replaced rather than mutated

- `ecosystem-issues.vue:17`: watch\(\) with { deep: true } traverses the entire source on every change — watch specific properties, use deep: 1 \(Vue 3.5+\), or drop deep if the source is replaced
- `performance-issues.vue:30`: watch\(\) with { deep: true } traverses the entire source on every change — watch specific properties, use deep: 1 \(Vue 3.5+\), or drop deep if the source is replaced

### ⚠️ [`vue-doctor/architecture/no-giant-component`](https://remylagerweij.github.io/vue-doctor/rules/architecture/no-giant-component) (1)

Extract logical sections into focused components or composables

- `architecture-issues.vue:2`: Component script has 405 lines — consider extracting logic into composables or child components

### ⚠️ [`vue-doctor/bundle-size/no-barrel-import`](https://remylagerweij.github.io/vue-doctor/rules/bundle-size/no-barrel-import) (1)

Import from the direct path: \`import { Button } from './components/Button'\` instead of \`./components\`

- `bundle-issues.vue:14`: Barrel import from "./components/index" — import directly from the source file to improve tree-shaking

### ⚠️ [`vue-doctor/bundle-size/no-full-lodash-import`](https://remylagerweij.github.io/vue-doctor/rules/bundle-size/no-full-lodash-import) (1)

Import the specific function: \`import debounce from 'lodash/debounce'\` — saves \~70kb

- `bundle-issues.vue:5`: Full lodash import adds \~70kb — import specific function: import debounce from "lodash/debounce"

### ⚠️ [`vue-doctor/bundle-size/no-moment`](https://remylagerweij.github.io/vue-doctor/rules/bundle-size/no-moment) (1)

Replace with \`import { format } from 'date-fns'\` \(tree-shakeable\) or \`import dayjs from 'dayjs'\` \(2kb\)

- `bundle-issues.vue:8`: moment.js is 330kb+ — use date-fns \(tree-shakeable\) or dayjs \(2kb\) instead

### ⚠️ [`vue-doctor/bundle-size/prefer-dynamic-import`](https://remylagerweij.github.io/vue-doctor/rules/bundle-size/prefer-dynamic-import) (1)

Use \`defineAsyncComponent\(\(\) =&gt; import\('./HeavyComponent.vue'\)\)\` for heavy components

- `bundle-issues.vue:11`: Static import of heavy library "@​monaco-editor/react" — use defineAsyncComponent\(\(\) =&gt; import\('@​monaco-editor/react'\)\) to lazy load

### ⚠️ [`vue-doctor/correctness/no-array-index-as-key`](https://remylagerweij.github.io/vue-doctor/rules/correctness/no-array-index-as-key) (1)

Use a stable unique identifier: \`:key="item.id"\` — index keys break on reorder/filter

- `correctness-issues.vue:39`: Avoid using array index "index" as key — use unique IDs for stable rendering

### ⚠️ [`vue-doctor/ecosystem/pinia-no-destructure`](https://remylagerweij.github.io/vue-doctor/rules/ecosystem/pinia-no-destructure) (1)

Directly destructuring a Pinia store breaks reactivity. Use \`storeToRefs\` instead.

- `ecosystem-issues.vue:11`: Directly destructuring a Pinia store breaks reactivity. Use \`storeToRefs\` instead \(e.g., \`const { count } = storeToRefs\(useMyStore\(\)\)\`\).

### ⚠️ [`vue-doctor/ecosystem/pinia-no-watch-store`](https://remylagerweij.github.io/vue-doctor/rules/ecosystem/pinia-no-watch-store) (1)

Use \`&lt;store&gt;.\$subscribe\(\)\` or watch specific primitive getters instead of deep watching the entire store.

- `ecosystem-issues.vue:17`: Watching an entire Pinia store object is extremely expensive. Use \`&lt;store&gt;.\$subscribe\(\)\` or watch specific primitive getters instead.

### ⚠️ [`vue-doctor/ecosystem/router-no-async-guard-without-next`](https://remylagerweij.github.io/vue-doctor/rules/ecosystem/router-no-async-guard-without-next) (1)

An async beforeEach/beforeResolve guard that declares \`next\` must call it, otherwise navigation never resolves. Prefer returning a value and dropping \`next\`.

- `ecosystem-issues.vue:39`: This async beforeEach guard declares \`next\` but never calls it, so navigation never resolves. Call \`next\(\)\` or drop the parameter and return a value.

### ⚠️ [`vue-doctor/ecosystem/router-no-string-push`](https://remylagerweij.github.io/vue-doctor/rules/ecosystem/router-no-string-push) (1)

Pass a route object \(e.g. \`{ name: 'user', params: { id } }\`\) instead of a path built with string interpolation to router.push/replace.

- `ecosystem-issues.vue:30`: Do not build a route path by string interpolation: params are not encoded and the route cannot be refactored. Pass a route object instead \(e.g. \`{ name: 'user', params: { id } }\`\).

### ⚠️ [`vue-doctor/performance/async-parallel`](https://remylagerweij.github.io/vue-doctor/rules/performance/async-parallel) (1)

Use \`const \[a, b\] = await Promise.all\(\[fetchA\(\), fetchB\(\)\]\)\` to run independent operations concurrently

- `js-perf-issues.ts:3`: 3 sequential await statements that appear independent — use Promise.all\(\) for parallel execution

### ⚠️ [`vue-doctor/performance/client-passive-event-listeners`](https://remylagerweij.github.io/vue-doctor/rules/performance/client-passive-event-listeners) (1)

Add \`{ passive: true }\` as the third argument: \`addEventListener\('touchmove', handler, { passive: true }\)\`

- `performance-issues.vue:23`: addEventListener\("touchmove"\) without { passive: true } — the browser waits for the handler before scrolling

### ⚠️ [`vue-doctor/performance/js-batch-dom-css`](https://remylagerweij.github.io/vue-doctor/rules/performance/js-batch-dom-css) (1)

Read layout \(\`offsetHeight\`, \`getBoundingClientRect\(\)\`\) before writing styles, not between style writes

- `js-perf-issues.ts:39`: Layout read between style writes forces a synchronous reflow — read layout first, then write styles

### ⚠️ [`vue-doctor/performance/js-combine-iterations`](https://remylagerweij.github.io/vue-doctor/rules/performance/js-combine-iterations) (1)

Fuse long \`.filter\(\).map\(\).filter\(\)\` chains, or chains that run inside a loop, into one \`.reduce\(\)\` or \`for...of\` pass

- `js-perf-issues.ts:11`: .filter\(\).map\(\).filter\(\) walks the array 3 times — fuse it into a single for...of or .reduce\(\) pass

### ⚠️ [`vue-doctor/performance/js-hoist-regexp`](https://remylagerweij.github.io/vue-doctor/rules/performance/js-hoist-regexp) (1)

Hoist a \`new RegExp\(\)\` whose pattern does not change out of the loop so it is compiled once

- `js-perf-issues.ts:21`: new RegExp\(\) with a loop-invariant pattern is recompiled on every iteration — hoist it above the loop

### ⚠️ [`vue-doctor/performance/js-index-maps`](https://remylagerweij.github.io/vue-doctor/rules/performance/js-index-maps) (1)

Build a \`Map\` indexed by the search key before the loop for O\(1\) lookups

- `js-perf-issues.ts:46`: array.find\(\) by key inside a loop is O\(n\*m\) — build a Map keyed by that field before the loop

### ⚠️ [`vue-doctor/performance/js-set-map-lookups`](https://remylagerweij.github.io/vue-doctor/rules/performance/js-set-map-lookups) (1)

Look values up in a \`Set\` \(O\(1\) instead of O\(n\)\): build it before the loop, or fill it next to an array the loop builds

- `js-perf-issues.ts:32`: array.includes\(\) in a loop is O\(n\) per call — the loop also fills this array, so collect into a Set \(or keep one next to it\)

### ⚠️ [`vue-doctor/performance/no-global-css-variable-animation`](https://remylagerweij.github.io/vue-doctor/rules/performance/no-global-css-variable-animation) (1)

Set the variable on the nearest element instead of a parent, or use \`@​property\` with \`inherits: false\`

- `performance-issues.vue:6`: Setting a CSS variable on the root element restyles every element that inherits it, on each change — set it on the nearest element that uses it, or register it with \`@​property\` and \`inherits: false\`

### ⚠️ [`vue-doctor/performance/no-large-animated-blur`](https://remylagerweij.github.io/vue-doctor/rules/performance/no-large-animated-blur) (1)

Keep blur radius under 10px, or apply blur to a smaller element

- `performance-issues.vue:13`: blur\(20px\) is expensive to animate — keep under 10px or apply to a smaller element

### ⚠️ [`vue-doctor/performance/no-layout-property-animation`](https://remylagerweij.github.io/vue-doctor/rules/performance/no-layout-property-animation) (1)

Use \`transform: translateX\(\)\` or \`scale\(\)\` instead — they run on the compositor and skip layout/paint

- `performance-issues.vue:19`: Animating layout property "left" causes expensive reflows — use transform or opacity instead

### ⚠️ [`vue-doctor/performance/no-permanent-will-change`](https://remylagerweij.github.io/vue-doctor/rules/performance/no-permanent-will-change) (1)

Add will-change on animation start and remove on end. Permanent promotion wastes GPU memory

- `performance-issues.vue:14`: Permanent will-change wastes GPU memory — add on animation start and remove on end

### ⚠️ [`vue-doctor/performance/no-scale-from-zero`](https://remylagerweij.github.io/vue-doctor/rules/performance/no-scale-from-zero) (1)

Use \`initial={{ scale: 0.95, opacity: 0 }}\` — elements should deflate like a balloon, not vanish into a point

- `performance-issues.vue:12`: Scaling from 0 creates a jarring pop-in effect — use scale\(0.95\) with opacity for a smooth entrance

### ⚠️ [`vue-doctor/performance/no-transition-all`](https://remylagerweij.github.io/vue-doctor/rules/performance/no-transition-all) (1)

List specific properties: \`transition: "opacity 200ms, transform 200ms"\` — or in Tailwind use \`transition-colors\`, \`transition-opacity\`, or \`transition-transform\`

- `performance-issues.vue:11`: transition: "all" animates every CSS property — list specific properties instead

### ⚠️ [`vue-doctor/reactivity/no-ref-from-prop`](https://remylagerweij.github.io/vue-doctor/rules/reactivity/no-ref-from-prop) (1)

Remove the ref and derive inline: \`const value = computed\(\(\) =&gt; transform\(props.propName\)\)\`

- `reactivity-issues.vue:7`: ref\(\) initialized from the prop \`modelValue\` and never updated — this copy won't stay in sync. Use computed\(\) or toRef\(\(\) =&gt; props.modelValue\) instead

### ⚠️ [`vue-doctor/reactivity/no-watch-for-computed`](https://remylagerweij.github.io/vue-doctor/rules/reactivity/no-watch-for-computed) (1)

Replace the watcher with a computed property: \`const value = computed\(\(\) =&gt; transform\(source\)\)\`

- `reactivity-issues.vue:11`: watch\(\) only derives \`derivedValue\` from its source and nothing else writes it — replace both with a computed property

### ⚠️ [`vue-doctor/reactivity/prefer-computed`](https://remylagerweij.github.io/vue-doctor/rules/reactivity/prefer-computed) (1)

Use \`const value = computed\(\(\) =&gt; expression\)\` instead of a watcher that only sets a ref

- `reactivity-issues.vue:16`: watchEffect\(\) that only sets a ref — replace with a computed property for better performance

_… and 14 more findings not shown. Use `--format json` for the complete list._
