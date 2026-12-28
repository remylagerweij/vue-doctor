# @remylagerweij/vue-doctor

## 2.5.0

### Minor Changes

- 7cb5068: Fix the false positives a scan of 1000 popular Vue repositories turned up, and make the score reflect how widespread a problem is.
  
  **Score formula 3.** A rule now costs more the more of the project it affects (full penalty at one finding per 20 files) instead of a flat amount, style preferences cost a quarter, and 75-89 is labelled "Good" ("Great" starts at 90). Scores change: re-check `--min-score`. See the scoring guide.
  
  **Fewer false positives**
  - `no-this-in-setup` no longer reports class components and class fields; nor class and Options API methods that happen to be called `setup`; `no-async-setup-without-suspense` has the same fix.
  - `vue/valid-v-slot` accepts slot names with a dot (`#item.name`, Vuetify).
  - `vue/no-dupe-keys` is a warning in `<script setup>`, where shadowing a prop is legal; it stays an error in the Options API.
  - `require-emits-declaration` and `vue/require-explicit-emits` run on Vue 3 only, and report one `$emit` once.
  - `no-barrel-import` ignores `index.vue` and default imports.
  - `no-hardcoded-secret` leaves Google browser keys to `no-secret-named-literal` (a warning) unless the file uses Gemini; Firebase web configs are not reported.
  - `no-eval` skips vendored files (`public/`, `vendor/`, `*.min.js`) and build scripts.
  - `no-direct-dom-manipulation` allows `document.createElement("meta")`.
  - TypeScript parser messages (`TS/1038`) are no longer reported as findings.
  
  **Better detection**
  - Quasar, VitePress and Slidev projects that do not list `vue` themselves are recognised.
  - `nuxt-no-img-element` now checks `<img>` in templates (not SVGs or OG image templates), and `nuxt-no-client-fetch-for-server-data` sees requests whose result is assigned or that sit in a `try` block.
- c8e0162: Monorepo root scans, standalone Nitro servers, and fixes from running 2.4.0 on a production monorepo.
  
  **Configuration**
  
  - New `overrides`: change, switch off or switch on a rule for some files (`{ files, rules, reason }`).
  
  **Monorepos**
  
  - A workspace no longer inherits its framework from a sibling, and a tool such as `@vue/test-utils`, `vue-tsc` or Vue Doctor itself no longer makes a package a Vue project. Workspaces that are left out are named in the output.
  - Standalone Nitro servers (`nitropack` or `nitro` without Vue) are scanned as framework `nitro`: server, security, dependency and dead code checks run, Vue and Nuxt rules do not. The JSON report's `framework` can now be `"nitro"`.
  - `ci run` and the GitHub Action scan every workspace of a monorepo root. `ci run` has a `--project` option and the action's `project` input is no longer ignored. The score and its delta are those of the lowest-scoring project.
  - `--project` also takes paths, and a name that matches nothing is an error (exit code 2) instead of a scan of the root.
  - Without a terminal, all workspaces are scanned instead of the prompt failing.
  - Dead code of a workspace comes from a knip run over the whole monorepo, as in a root scan. Knip's workspace filter missed unused exports and types, so `vue-doctor baseline` (which already used the whole run) and a scan of the same workspace disagreed.
  
  **CLI and Action**
  
  - The GitHub Action runs the CLI version of its own checkout, so pinning the action pins the CLI.
  - `vue-doctor baseline` accepts `--offline`.
  - `--fix` names the findings whose codemod needs `--unsafe`; rule pages, `rules` and `explain` name the right flags.
  - Unused exports, types and duplicates (`knip/*`) have a line and column. Existing baselines keep matching.
  
  **Rules**
  
  - `require-input-validation`: a header accessor passed to a helper (`locate((name) => getHeader(event, name))`) is not unvalidated input; a callback that reads input, passed to a listed validator, is validated.
  - `js-min-max-loop`: only numeric sorts of which the first or last element is read, with the right function (`Math.min` or `Math.max`).
  - `js-set-map-lookups`: arrays created inside the loop are not reported.
  - `no-global-css-variable-animation`: only custom properties set on the document root or body.
  - `nuxt-require-seo-meta`: only `useHead` calls that `useSeoMeta` can replace.
  - `no-unsafe-html-sink`: a script constant or `computed` that is sanitized is accepted in `v-html`; new `sanitizers` option for project wrappers.
  - Accessibility rules check the root elements of a component with several roots.
  - `no-setup-props-destructure`: reports `const { x } = props` in `<script setup>`.
  - `server-no-console-in-handler`: the codemod also removes statements directly after a `case x:` or `default:` label.
  - `server-no-console-in-handler`: the codemod also removes a `const` with a literal or property value that only the removed call read; a `const` set by a call keeps just the call.
  - `nuxt-no-window-in-ssr`: a parameter, variable or import named `document` or `window` is not the browser global. Handlers that call each other, `onScopeDispose` callbacks, and handlers whose name also occurs as a string or object key in the template are recognised as browser-only.
  - `no-mutation-in-computed`: arrays built by a helper function, or held by a `Map` that the getter fills, may be changed.
  - `no-array-index-as-key`: only keys of elements (`h()`, JSX), not `key` fields of plain objects.
  - `no-direct-dom-manipulation`: lookups that only read are not reported.
  - `secure-cookie-flags`: `sid` counts only as a word of its own, so a `sidebar` cookie is not a session cookie; the same for `author` and `accessibility`.
  - `prefer-defineProps-destructure`: a props object that the template spreads (`v-bind="{ ...props }"`) is not reported.
  - `no-async-setup-without-suspense`: not reported in Nuxt projects, where the root component wraps the whole app in `<Suspense>`.
  - Clearer messages for `no-giant-component`, `no-dependency-install-scripts`, `js-set-map-lookups` and `prefer-defineProps-destructure`.

### Patch Changes

- `<!-- vue-doctor-disable-next-line --!>` (an ending HTML parsers accept) hides all findings, like the `-->` form; `--!>` was read as a rule name. The analysis cache hashes with SHA-256 instead of SHA-1, so the first scan after upgrading starts with a cold cache.

## 2.4.0

### Minor Changes

- c6a6f72: Add an opt-in Accessibility rule pack (`vue-doctor/accessibility/*`, 11 rules) that checks Vue templates and JSX/TSX: `require-img-alt`, `require-iframe-title`, `require-button-name`, `require-link-name`, `require-form-control-label`, `click-events-have-key-events`, `no-positive-tabindex`, `no-invalid-aria-attribute`, `no-invalid-role`, `no-aria-hidden-on-focusable` and `role-has-required-aria-props`.
  
  The rules ship off by default (preview). Turn them on in `vue-doctor.config.*` with `"rules": { "vue-doctor/accessibility/*": "warn" }` or per rule. Rules with default severity `off` can now be enabled through `rules` end to end (lint, template and project-check passes, and the analysis cache); a key that names the rule opts it in, and so does a group key of a category made up entirely of previews (`vue-doctor/accessibility/*`); broader keys such as `vue-doctor/*` or `*` only change severities and never opt in; the last matching key wins, `ignore.rules` still excludes them and presets never enable them.
  
  The rules only check native HTML elements, treat `:attr` bindings as present, skip elements with `v-bind="obj"`, and skip a component's root element (it receives attributes through fallthrough) and test files.
- 1f62dd8: Add a Composition API rule pack as opt-in preview rules (off by default; enable each one in `rules`, they turn on by default in 3.0):
  
  - `vue-doctor/correctness/no-instance-api-after-await`: lifecycle hooks, `provide`/`inject`, `useSlots`/`useAttrs`/`useTemplateRef`/`useId`/`useModel` and imported `vue-router`/`vue-i18n` composables called after an `await` in a composable, `async setup()`, event handler or hook callback, where the component instance is gone. Top-level `await` in `<script setup>` and Nuxt plugin/middleware/`defineNuxtComponent` contexts are not reported.
  - `vue-doctor/correctness/no-instance-api-in-async-callback`: the same APIs called inside `setTimeout`/`setInterval`/`requestAnimationFrame`/`nextTick`, promise reactions, event listeners or non-immediate `watch` callbacks.
  - `vue-doctor/reactivity/no-unowned-watcher`: `watch`/`watchEffect` created after an `await` or in such a callback in component code, with the stop handle discarded, so it is never stopped.
  - `vue-doctor/reactivity/no-reactive-spread-return`: `return { ...state }` of a `reactive()` object (or `setup()` props) from `setup()`, a composable or a Pinia setup store.
  - `vue-doctor/reactivity/no-setup-props-destructure`: props destructured in a component's `setup()` parameter list or body (not `defineProps` in `<script setup>`).
  - `vue-doctor/reactivity/no-primitive-watch-source`: `watch(state.count)`, `watch(props.count)` or `watch(count.value)` where the source is certainly a primitive, which Vue rejects as an invalid watch source.
  
  Rules that are off by default can now be enabled from the project config: a `rules` key that names the rule (`"vue-doctor/reactivity/no-unowned-watcher": "warn"`) runs it; a group key opts in previews only for a category made up entirely of previews (such as `vue-doctor/accessibility/*`), so `vue-doctor/reactivity/*` and `vue-doctor/*` change severities of the rules that already run but do not enable these. Opting in a rule also invalidates the analysis cache for the analyzer that runs it.
- e5b5811: Implement faster worker-pooled template linting, unified `.gitignore` matching, incremental `--watch` mode, `explain <rule>` command, and safe verbose code frames:
  
  - **Worker-pooled ESLint template pass**: Extracted shared flat-config/lint core (`eslint-vue-core.ts`) and added a `worker_threads` worker (`eslint-worker.ts`) to shard batches across up to 4 workers with per-batch timeouts when scanning >24 `.vue` files from the built bundle, preserving deterministic diagnostic ordering and in-process fallback.
  - **Unified `.gitignore` matcher**: Added `gitignore.ts` supporting root and nested `.gitignore` files, comments, trailing `/` directory patterns, leading `/` anchored patterns, `*`/`**`/`?`/`[...]` globs, and `!` negation overrides, wired into both `runEslintVue` and `listProjectSourceFiles`.
  - **Incremental `--watch` mode**: Added `-w, --watch` flag and `watchProject` (`commands/watch.ts`) with recursive watching, ignore filters, ~150ms debouncing, `AnalysisCache` reuse, and concise score/error/warning delta output.
  - **`explain <rule>` command**: Added dedicated lazy-loaded `commands/explain.ts` supporting canonical IDs, bare IDs, `vue/*`, and 1.x aliases via `findRuleMeta`, formatted metadata (including frameworks, CWE/OWASP, guidance, docs URL), `--json` output, and exit code 2 for unknown rules.
  - **Verbose code frames**: Added safe compact code-frame previews in `--verbose` terminal output while skipping code frames whenever secret/env rules or `maskSecrets` apply.
- 4110c9b: Add safe/unsafe codemod engine (`--unsafe`), 12 new deterministic idempotent codemods (expanding fixable rules from 2 to 14), and GitHub PR one-click suggestion blocks for single-line safe fixes.

### Patch Changes

- 176b2cd: Update dependencies: `oxlint` 1.86 to 1.98 (a file-level finding on a Vue file, such as `no-giant-component`, is now reported at the first line of the script including leading comments), `eslint` 10.17, `@typescript-eslint/parser` 8.76, `knip` 6.57 and `tsdown` 0.23.11.

## 2.3.0

### Minor Changes

- 4e4f095: - Fix 5 fuzzer-discovered defects across supply-chain manifest/lockfile parsing and secret heuristics: strip leading UTF-8 BOMs in shared manifest, lockfile, and config readers; index JSON key lines in a single linear pass via `buildKeyLineIndex` (`no-remote-dependency-spec`, `no-dependency-install-scripts`); eliminate quadratic regex backtracking on repeated `<` characters and cap oversized value inspection in `secrets/primitives.ts` and `secrets/heuristics.ts`.
  - Surface Oxlint JS plugin host errors via `onHostError` in `runOxlint`, record errored files in `skipped` so `--strict` catches them and `report@2` exposes them, and skip persisting empty cache entries for host-errored files.
  - Calibrate `correctness/no-direct-dom-manipulation` to allow static `document.createElement(tag)` calls for programmatic non-template elements (`a`, `canvas`, `textarea`, `script`, `style`, `link`, `img`, `iframe`, `audio`, `video`) while keeping template/layout elements and dynamic tags flagged.
  - Add a labeled precision sampling harness (`packages/vue-doctor/scripts/benchmark/precision.mjs`, `benchmarks/precision.json`) enforcing `< 1%` false-positive rate for `error` rules and `< 5%` for `warning` rules.

### Patch Changes

- 7879363: Update dependencies: `@typescript-eslint/parser` 8.75.0, `eslint` 10.17.0 and `knip` 6.56.0 (runtime), plus `tsdown` 0.23.10 and `@types/node` 26.6.12 (development). The composite action now uploads SARIF with `github/codeql-action/upload-sarif` v4.39.6.

## 2.2.1

### Patch Changes

- Dependency updates: `eslint-plugin-vue` 10.13, `vue-eslint-parser` 10.5, `knip` 6.51 and `minimatch` 11.0.12 (fixes GHSA-3924-r96c-gp9w). The repository also gains a rule fuzzing harness (`npm run fuzz`) and a 25-repo benchmark with a regression gate; neither changes the published package.

## 2.2.0

### Minor Changes

- 15eb8b0: `vue-doctor agents install` can now install hooks, both opt-in. `--hooks` adds an end-of-turn hook for Claude Code (`Stop` in `.claude/settings.json`) and Cursor (`stop` in `.cursor/hooks.json`) that scans the files the agent changed and hands new findings back to it. It reports a given set of findings once per session and never loops, is fast (changed files only, no dead-code analysis, no network from the scan), and fails open. `--pre-commit` adds an advisory git pre-commit hook that prints findings and never fails the commit; it is only written when no pre-commit hook exists, and husky, lefthook and simple-git-hooks projects get a snippet to add instead. Settings are merged without touching other keys, re-runs change nothing, and `--remove` with the same flags takes the hooks out again. New options: `--hooks`, `--pre-commit`, `--runner <command>`, `-y, --yes`.
- 461856b: Add `--diff-lines` (config: `diffLines`) to report only the findings a change introduces. It implies `--diff` and keeps findings whose line was added or modified versus the same merge base (a zero-context `git diff` of the working tree); new and untracked files count as fully changed, renames follow the new path, and a finding without a line is kept when its file changed. A diff scan analyses changed source files only, so dead code (knip) and findings on non-source files such as `.env`, lockfiles or `package.json` (including the dependency audit) never appear in it. The config key applies to the scan command's `--diff` mode, not to `ci run`. Findings off the changed lines are dropped before the baseline, score and gate, so the text report, JSON report and exit code agree; the JSON report marks the scope with `changedLinesOnly` and counts what was left out in `outsideChangedLines`.
- 87e4e91: Add `--no-inline-disables` (API: `diagnose(dir, { inlineDisables: false })`, MCP `scan`: `ignore_inline_disables`) for audits: `vue-doctor-disable` comments are ignored, so every finding is reported and counts toward score and gates. The report gains an optional `inlineDisables` field with the number of findings the comments would have hidden. Config `ignore` entries and baselines still apply.
- 541533a: The `@remylagerweij/vue-doctor/eslint-plugin` export now ships `configs.recommended` and `configs.nuxt` rule sets, usable from `oxlint.config.ts` and ESLint flat configs. New guides cover editor integration (Oxlint and ESLint) and pre-commit hooks.

### Patch Changes

- Update runtime dependencies: eslint 10.16, @typescript-eslint/parser 8.74 and knip 6.49.

## 2.1.2

### Patch Changes

- dcc7813: `--fix` now only rewrites what the scan reports. It first runs the lint and template passes (honouring the project config, `vue-doctor-disable` comments and `--diff`), then applies a codemod only at the reported locations, writes each file atomically, and scans the fixed code. Previously it rewrote matching patterns in every source file, including suppressed or disabled findings.
  
  - Removed the blanket `.sort(` to `.toSorted(` rewrite, which silently stopped in-place sorts such as `items.sort()` from sorting. `vue-doctor/performance/js-tosorted-immutable` is not auto-fixed: the rule cannot tell whether `x` in `[...x].sort()` is an array, and `toSorted` throws on a Set or string (and needs an ES2023 `lib`). Switch to `toSorted` by hand where `x` is an array.
  - Removed the `v-for` key codemod: it guessed `:key="item.id || item"`, which is not a correct key in general. Add keys by hand.
  - The lodash codemod (`vue-doctor/bundle-size/no-full-lodash-import`) leaves default, namespace and inline `type` imports alone. The `rel="noopener noreferrer"` codemod (`vue/no-template-target-blank`) handles `>` inside attribute values and self-closing tags, ignores `<a-button>`-style components and skips links with a dynamic `:rel`.
  - `vue-doctor/bundle-size/no-full-lodash-import` and `vue/no-template-target-blank` are now `fixable: true` in reports, `vue-doctor rules` and the MCP server (no rule was marked fixable before, and `--fix` attributed its rewrites to rule IDs that do not exist).
  - `--fix --dry-run` prints a proper unified diff with hunks, and `--fix` cannot be combined with `--no-lint`.

## 2.1.1

### Patch Changes

- 6dbe480: Update runtime dependencies: eslint 10.15, eslint-plugin-vue 10.12.1, vue-eslint-parser 10.4.2, @typescript-eslint/parser 8.73, knip 6.46, commander 15.1 and @clack/prompts 1.9.

## 2.1.0

### Minor Changes

- 0520d22: Server rules, reworked after scanning a real Nuxt 4 monorepo, where almost every finding of these rules was a false positive.
  
  - **Rule options.** A rule can now take options next to its severity, `["warn", { ... }]`; until now the tuple form was accepted and ignored. Unknown option names and wrong types are config errors (exit code 2); options given to a rule that takes none are ignored with a warning. Each rule page lists its options. On Nuxt projects the server rules also receive what a pre-scan of the project finds (`server/utils` guards, the session cookie's SameSite), and changing those files invalidates the lint cache.
  - **`server/require-input-validation`**: `safeParse`, `parseAsync` and `safeParseAsync` count as validation (the pattern was case-sensitive, so `safeParse` never matched), as does a read nested in the validator call (`S.parse(await readBody(e))`), inside an object, array, `??`/`||` or conditional (`S.safeParse({ id: getRouterParam(e, "id") ?? "" })`), or behind `.catch()`/`.then()`. Webhook signature checks validate what they are handed (`stripe.webhooks.constructEvent`, `verify*`, any call given the signature header), as does a same-file function that checks its first parameter with `typeof`/`instanceof`/a schema, and a `switch` over the value. A route param only needs a presence check that throws (`if (!id) throw createError(...)`): it is always a string. New option `validators` for project helpers such as `parseBody`.
  - **`server/auth-missing`**: recognises guards named like `requireAdmin`/`ensureAdmin`/`assertOrgMember`/`requirePlatformOperator`, and `server/utils` functions (auto-imported) that read the session and throw a 401/403, directly or through each other. A bare `userId`/`token` member name no longer counts as an auth check; `event.context.user`/`auth`/`session` still does. New option `authFunctions`.
  - **`server/csrf-on-mutating-routes`**: reports only routes that authenticate with a session cookie (Supabase, nuxt-auth-utils, h3 sessions, `getCookie`, or a project helper that reads one), now also when they read no body. Nothing is reported when the session cookie is SameSite `lax`/`strict` (read from `nuxt.config`: `@nuxtjs/supabase`, `nuxt-auth-utils` and `@sidebase/nuxt-auth` default to `lax`), when `nuxt-security`/`nuxt-csurf` is installed, or when a server middleware checks `Origin`/`Sec-Fetch-Site`. Signature-verified hooks, header-secret authentication and an explicit `content-type` assertion count as mitigations; a JSON body does not (h3's `readBody` parses form posts too). Only real comparisons of the `Origin`/`Referer`/`Sec-Fetch-Site` header count, not `getRequestURL(event).origin`. New options `sessionFunctions`, `sessionCookieSameSite`, `csrfProtection` and `reportSameSiteLax`.
  - **`server/server-no-console-in-handler`**: flags only `console.log`, `console.debug` and `console.trace` (debug leftovers that can leak request data); `console.info`/`warn` on a degraded path are legitimate operational logging. It no longer recommends a logging library.
  - **New `vue-doctor/server/no-leaky-error-rethrow`** (warning, CWE-209): `createError({ statusMessage | message })` carrying a caught error's message (or a Supabase/Prisma `{ error }` result's), which the client receives; and a `catch` that turns everything into a 500 although its `try` block throws 4xx errors, without letting them through (`isError(e)`, `e.statusCode`).
  - **Removed `vue-doctor/nuxt/nuxt-require-server-route-error-handling`.** Nitro already turns an unhandled error into a logged, generic 500, and the rule's advice (wrap every handler in try/catch and rethrow `createError`) swallowed 4xx statuses and leaked error messages. The ID still works in `rules`, `ignore.rules` and suppression comments, with a warning, but selects nothing; it does not carry over to the new rule.
- Smart Stack Adaptation:
  - Add toolchain capability gating (`typescript`, `nuxt-image`, `ssr`, `props-destructure`) to eliminate false positives on non-matching project stacks.
  - Add full support for Nuxt 4 directory topology (`app/`) and custom `srcDir`, `serverDir`, `dir.pages`, and `dir.layouts`.
  - Support solution-style `tsconfig.json` files by automatically resolving `tsconfig.app.json` for oxlint analysis.
  - Add framework-aware template rule configuration, including Quasar `q-*` component casing tolerance.
  - Eliminate Knip dead-code false positives for ambient `.d.ts` declaration files and auto-imported symbols from `unplugin-auto-import` and `unplugin-vue-components`.
  - Statically respect project ESLint and Oxlint configurations for template rule options and rule suppressions.

### Patch Changes

- 760d968: Dogfood improvements:
  - Support pnpm 9 `catalog:` protocol versions from `pnpm-workspace.yaml` in monorepos.
  - Infer Vue version for Nuxt applications that don't list a direct `vue` dependency in `package.json`.
  - Prevent plain Vue workspaces in monorepos from erroneously inheriting a sibling workspace's `nuxt` framework.
  - Ignore type-only imports (`import type ...`) across import rules (`nuxt-no-head-import`, `no-barrel-import`, `prefer-dynamic-import`, `no-moment`, `no-full-lodash-import`).
  - Filter out test files and fixtures from Knip dead file findings.
- d4304cf: Fewer false positives in ten rules, found by running Vue Doctor on a large Nuxt 4 monorepo.
  
  - `correctness/prefer-defineProps-destructure` only runs when the project's installed Vue is 3.5+ (or `propsDestructure: true` is set) and `propsDestructure` is not disabled in `nuxt.config`/`vite.config`. It skips props objects used as a value (`toRefs(props)`, `toRef(props, "x")`, `watch(props)`, spreads, `Object.keys(props)`, composable arguments, `v-bind="props"`) and now also reports `withDefaults(defineProps())`.
  - `nuxt/nuxt-no-process-env-in-client` only checks files that end up in the client bundle (srcDir `components`, `pages`, `layouts`, `composables`, non-`.server` `plugins`, `middleware`, `stores`, `utils`, `app.vue`, `error.vue`); `scripts/`, `bin/`, `server/`, `shared/` and config files are Node code.
  - `reactivity/no-watch-for-computed` only reports a watcher whose assignment reads the watch source and whose target ref nothing else writes (script assignments, `v-model`, template handlers, composable arguments, returned refs).
  - `reactivity/no-cascading-mutations` detects real cascades (a watcher writes state that another watcher watches and derives from) instead of counting assignments in one watcher.
  - `reactivity/no-mutation-in-computed` recognises more values created inside the getter: ternaries and fallbacks of fresh values, `split`/`match`, `Object.keys/values/entries`, `Array.from/of`, `new Map/Set/Array`, `structuredClone`, and `.get()` of a getter-local container; TypeScript casts are looked through.
  - `reactivity/no-ref-from-prop` skips `initial*`/`default*` props and copies that are written later (editable drafts, refs re-synced by a watch), and now also covers destructured props.
  - `correctness/no-prevent-default` only checks `.vue` files, treats a call after a guard `return` as conditional, and skips named handlers registered with `addEventListener`/`useEventListener`.
  - `security/no-secret-named-literal` ignores values that are environment variable names, and no longer says "client code" for scripts and test support files.
  - `security/no-javascript-url` words a static `javascript:void(0)` / `javascript:;` placeholder as an accessibility/CSP problem; dynamic `javascript:` URLs keep the XSS wording.
  - `supply-chain/no-dependency-install-scripts` skips install scripts that only `echo`/`true`/`exit 0`, and dependencies reviewed in npm `allowScripts` / `.npmrc allow-scripts`, pnpm `onlyBuiltDependencies` (and the never/ignored lists), Bun `trustedDependencies` or Yarn `dependenciesMeta.*.built: false`.
- 490c33e: The eslint-plugin-vue pass now parses `<script lang="ts">`, so the rules that read the script work on TypeScript SFCs.
  
  - `vue/require-explicit-emits` no longer reports events declared with a typed `defineEmits<…>()`. Before, a TypeScript script was skipped, so every `$emit` in the template was flagged.
  - `vue/no-mutating-props`, `vue/no-dupe-keys`, `vue/no-template-shadow`, `vue/no-ref-as-operand` and the computed-property rules (`no-side-effects-in-computed-properties`, `no-async-in-computed-properties`, `return-in-computed-property`, `no-computed-properties-in-data`) now check TypeScript SFCs. Expect new findings where these rules were silent before.
  - TypeScript syntax in template expressions (`value as string`, `item!`) is parsed too.
  - A script that still fails to parse is linted without it, and the rules that need the script are turned off for that file so they cannot report a component as if it had no script.
  - New dependencies: `@typescript-eslint/parser` and `typescript` 6.0 (the last line with a JavaScript API). Vue Doctor uses its own copy, even when the project hoists TypeScript 7. `--debug` lists both versions.
- d283981: Narrow nine performance rules that reported mostly false positives on a real Nuxt 4 monorepo:
  
  - `js-combine-iterations` reports only chains of three or more iteration methods, or two-step chains evaluated inside a loop or array callback. It skips small array literals (up to 8 elements) and a `.filter(Boolean)` or type-guard filter that only compacts a preceding `.map()`.
  - `js-tosorted-immutable` skips spreads of Sets, Maps and iterators (`.values()`, `.keys()`, `.entries()`, `new Set(...)`, values declared or typed as a Set or Map, `ref(new Set())`), which have no `toSorted`. The help now says the rewrite is for readability and needs an ES2023 target.
  - `async-parallel` treats destructured bindings and expression-statement awaits as dependencies. It treats auth, rate-limit and validation guards (`ensureAdmin`, `requireOrganizationContext`, `enforceRateLimit`, …) and unbound writes that precede other awaits as barriers, and calls on the same receiver with the same key as ordered. It also requires at least two awaits that are not request accessors (`readBody`, `serverSupabaseClient`, …).
  - `js-set-map-lookups` skips declared array literals of up to 16 elements that are never grown.
  - `js-index-maps` reports only key-equality predicates (`find(x => x.id === id)`) on an array that is not declared or reassigned inside the loop.
  - `no-deep-watch` skips primitive sources (primitive props, refs of primitives) and getters that return a literal of plain reads, and suggests `deep: 1` (Vue 3.5+).
  - `client-passive-event-listeners` checks only `touchstart`, `touchmove`, `wheel` and `mousewheel`, and skips handlers that call `preventDefault()`.
  - `js-batch-dom-css` reports layout thrashing (a layout read between style writes, or a loop body that both reads layout and writes styles) instead of consecutive style writes.
  - `js-hoist-regexp` reports only a `new RegExp()` whose arguments are all literals or loop-invariant identifiers.
- 63834c6: `no-async-setup-without-suspense` no longer reports `app.vue`, `error.vue`, pages and layouts in Nuxt projects: Nuxt renders them inside `<Suspense>` through `<NuxtPage>` and `<NuxtLayout>`. Both the Nuxt 4 `app/` layout and the Nuxt 3 root layout are recognised; plain components are still reported.
- 0581074: Dead-code analysis no longer reports every page, component and server route of a Nuxt project as unused when `.nuxt/` is missing (a fresh checkout before `nuxi prepare`). Knip needs Nuxt's generated types to see auto-imports and aliases, so in that case unused files, exports and types are left out, the dead-code analyzer is listed as incomplete with a reminder to run `nuxi prepare`, and the partial result is not cached. The dead-code cache key now covers the generated `.nuxt/` files knip reads, so a scan after `nuxi prepare` analyses again instead of reusing the result from before.
- cfbae2e: `nuxt-no-window-in-ssr` recognises more code that never runs on the server: `onBeforeMount` and VueUse event helpers, functions that are only called from lifecycle hooks, DOM event listeners or template event handlers (followed through helper chains in the same file), `watch` callbacks without `immediate`, post-flush effects, same-file guard helpers such as `function isBrowser() { return typeof window !== "undefined" }`, and pages whose route has `ssr: false` in the `routeRules` of `nuxt.config` (or a client-only app with `ssr: false`). Functions exported from a module or returned from a composable are still reported, since their callers are in other files.
- f4001d2: Rules about shipped code no longer run on test files. Browser-run component and end-to-end tests touch `window` and the DOM by design and are not worth micro-optimising, so `nuxt-no-window-in-ssr`, `no-direct-dom-manipulation`, the other Nuxt rendering rules, every `performance` and `bundle-size` rule and a few component-structure rules skip `*.spec.*`, `*.test.*`, `*.cy.*`, files under `test/`, `tests/`, `__tests__/`, `__mocks__/`, `__fixtures__/`, `e2e/` and `cypress/`, and test-runner config files. Security rules still run on them. Each rule page says whether it checks test files.

## 2.0.4

### Patch Changes

- docs: improve package discoverability, description, README, and npm keywords.

## 2.0.3

### Patch Changes

- Minor dependency upgrades: knip, zod, eslint, happy-dom, @types/node, fast-uri.

## 2.0.2

### Patch Changes

- eb5830a: `ci run` keeps PR comments separate per scanned directory. When a workflow scans several monorepo projects in parallel (one matrix job each), every job used to overwrite the same sticky summary, so only the last project to finish was visible, and each job deleted the other jobs' review comments as stale. The sticky summary marker now carries the scanned directory (`<!-- vue-doctor:summary:apps/web -->`) and the summary title names it; review comments carry a `<!-- vue-doctor:scope:… -->` marker and a scan only updates or removes its own. A scan of the repository root keeps the existing markers, so single-project repositories see no change.

## 2.0.1

### Patch Changes

- 16b0de2: `ci run` now anchors PR review comments and annotations at repository-relative paths. When the scanned directory was not the repository root (a monorepo app such as `apps/web`, or a workspace project), review comments used project-relative paths and GitHub rejected every one with `422 path could not be resolved`. `--feedback annotations` in `ci run` now goes through the same escaped formatter as `--format github`, so a finding message can no longer inject a workflow command.

## 2.0.0

📦 **NPM Package**: [`@remylagerweij/vue-doctor`](https://www.npmjs.com/package/@remylagerweij/vue-doctor) (`npm i -D @remylagerweij/vue-doctor` / `npx @remylagerweij/vue-doctor@latest`)

### Major Changes

- 4dc773e: Vue Doctor 2.0. See the migration guide for every breaking change.
  
  - Requires Node.js `^22.12.0 || >=24.0.0` (Node 20 is end-of-life).
  - `import "@remylagerweij/vue-doctor"` is now the side-effect-free programmatic API (`diagnose()`, types). `./api` remains as an alias. The `diagnose()` result shape changed: `{ project, diagnostics, score, label, skipped, timings }`, and it now includes template (eslint-plugin-vue) findings like the CLI.
  - Status output (banner, spinners, hints, warnings) now goes to stderr; stdout carries only the report. `--json` across several workspace projects prints a single `{ "projects": [...] }` document.
  - Exit codes are now a stable contract: `0` ok, `1` gate breached, `2` usage/config error, no Vue project or cancelled prompt, `3` analyzer failure with `--strict`. New gating flags: `--fail-on <none|error|warning>` (default `none`), `--gate <new|all>`, `--min-score <0-100>`, `--strict`. Unknown flags and invalid values now exit `2`.
  - Vue Doctor no longer tries to install or switch Node versions via nvm. Lint runs on the current Node when it satisfies `^22.12.0 || >=24.0.0`; otherwise the lint pass is skipped with the detected version and install guidance. Node 23 is not supported.
  - Template checks (eslint-plugin-vue) now actually run: they previously spawned `npx eslint` with an eslintrc config that ESLint 10 no longer supports, silently returned nothing, and used a shell. They now run in-process with Vue Doctor's own bundled ESLint (flat config; your project's ESLint and config are never loaded) and honor the root `.gitignore`. Added `vue/no-template-target-blank` (Security). Expect new findings and a lower score on projects that were previously never checked.
  - `--diff` now works in monorepo sub-projects (project-relative paths), includes untracked files, rejects invalid refs, warns on stderr before falling back to a full scan, and skips the project when no source files changed.
  - Vue Doctor never modifies project files anymore: the on-disk `eslint-disable` neutralisation (which could leave files modified after Ctrl-C or a crash) is gone. `eslint-disable` / `oxlint-disable` comments no longer hide findings (files containing them are linted from a temp copy; the template check runs ESLint with `--no-inline-config`). Use the new `// vue-doctor-disable-next-line [rules]`, `vue-doctor-disable-line`, `vue-doctor-disable` / `vue-doctor-enable` and `vue-doctor-disable-file` comments (also as HTML comments in `.vue` templates, with an optional `-- reason`). `diagnose()` results gain `suppressed: { count, byRule }` and `foreignDirectives`.
  - Configuration is validated (exit `2` with the offending keys) instead of being silently ignored, and `vue-doctor.config.ts/.mts/.js/.mjs` are supported via `defineConfig()`. New keys: `extends` presets, per-rule `rules` severities, `gate`, `audit`, `baseline`, `pr`. `lint`, `deadCode`, `verbose` and `diff` are now honoured. `ignore.paths` was never read; use `ignore.files`. A JSON Schema ships at `@remylagerweij/vue-doctor/schema.json`.
  - New `vue-doctor baseline` command and `--baseline <file>` flag (or config `baseline`): findings get a stable `fingerprint` (rule + file + normalized source line) and `status: "baseline" | "new"`, so `--gate new` fails only on findings introduced after the baseline.
  - Dead-code analysis moved to Knip 6 (oxc-based; the `typescript` runtime dependency is gone, Vue Doctor no longer pulls it into your install). Dead code is now also reported for projects without an installed `node_modules` and no longer depends on where the project lives on disk (previously it silently returned nothing without `node_modules`).
  - New `--quiet`, `--debug` (or `DEBUG=vue-doctor:*`), `--timings` and `--no-color` flags; the JSON report includes per-analyzer `timings`. When an analyzer cannot run, a prominent warning now lists it with the reason in every output mode (also `--json` and `--score`).
  - Re-runs are much faster: findings are cached per file content hash in `node_modules/.cache/vue-doctor` (or the user cache directory for projects without `node_modules`; `VUE_DOCTOR_CACHE_DIR` overrides), and only changed files are re-analyzed. The cache invalidates on tool, Vue Doctor or analyzer-config changes; `--no-cache` or config `cache: false` disables it.
  - Five rules that were registered but never ran are now on: `no-eval` (Security, error), `pinia-no-destructure`, `pinia-no-watch-store`, `router-no-string-push` and `router-no-async-guard-without-next` (Ecosystem, warning). Their false positives were fixed first: `pinia-no-destructure` ignores destructured actions, `pinia-no-watch-store` no longer matches names like `restore`, `router-no-string-push` only reports paths built by interpolation or concatenation (not static paths such as `/login`), and `router-no-async-guard-without-next` now reports an async guard that declares `next` and never calls it (returning nothing is valid in Vue Router 4). `no-eval` also catches `window.eval()` and `globalThis.eval()`. Expect new findings.
  - Severity policy: a rule defaults to `error` only when it is a high-confidence Security rule or a Correctness rule that reliably indicates a bug; everything else is a `warning`. Now `error`: `no-eval`, `no-this-in-setup` and the `eslint-plugin-vue` correctness checks (`require-v-for-key`, `valid-v-slot`, `valid-v-bind`, `valid-v-on`, `valid-v-model`, `no-dupe-keys`, `no-duplicate-attributes`, `return-in-computed-property`). Demoted to `warning`: `no-secrets-in-client-code` (medium confidence), `no-async-setup-without-suspense`, `no-nested-component-definition`, `no-fetch-in-watch`, `no-mutation-in-computed`, `no-reactive-replace`, `no-watch-for-computed`, `no-global-css-variable-animation`, `no-layout-property-animation`, `nuxt-async-client-component`, `nuxt-no-process-env-in-client`, `nuxt-no-window-in-ssr`, `nuxt-require-server-route-error-handling`, `vue/no-use-v-if-with-v-for`, `vue/no-mutating-props`, `vue/no-computed-properties-in-data`, `vue/no-side-effects-in-computed-properties`, `vue/no-async-in-computed-properties` and `vue/no-ref-as-operand`. A unique rule now costs 0.75 score points as a warning instead of 1.5 as an error, so scores rise on projects that triggered the demoted rules, and `--fail-on error` no longer fails on them (use `--fail-on warning` or the `rules` config to keep that). Override any rule with the `rules` config. The rules page lists every rule with its default severity (generated by `npm run rules:table`).
  - Fewer false positives in seven rules: `no-missing-await-nextTick` (only bare discarded calls), `no-async-setup-without-suspense` and `no-this-in-setup` (only the real setup scope, not nested functions or Options API methods), `no-array-index-as-key` (only when the index is used as a `key`), `nuxt-no-window-in-ssr` (skips `import.meta.client`/`typeof window` guards, client-only hooks and `.client` files), `js-set-map-lookups` (only array receivers) and `require-emits-declaration` (only when `defineEmits`/`emits` is missing).
  - Interactive prompts and progress now use `@clack/prompts` (replacing `prompts` and `ora`). Progress shows one spinner naming the running analyzers, then a ✔/✖ line per analyzer; without a TTY or in CI it prints plain lines, and `--quiet` prints nothing. Cancelling a prompt exits `2`.
  - **Breaking:** the JSON output is now the versioned `vue-doctor/report@2` document (JSON Schema at `@remylagerweij/vue-doctor/report-schema.json`). It always has the `projects[]` shape, also for a single project (previously a flat object, and `{ "projects": [...] }` only for several). Findings are now `findings[]` with `ruleId`, `file` (POSIX, project-relative), `confidence`, `docsUrl`, `codeFrame` and `agentPrompt`; `diagnostics`, `rule`, `skippedChecks`, `elapsed` and `timestamp` are gone (use `findings`, `ruleId`, `skipped`, `timings.total` and `generatedAt`). New `--format <text|json|jsonl>` (`--json` stays as an alias), `--output <file>` and `--no-timestamp`.
  - **Breaking:** rule IDs are now namespaced by category: `vue-doctor/<category>/<rule>` (for example `vue-doctor/security/no-eval`, `vue-doctor/bundle-size/no-moment`). This is the ID in the JSON report (`ruleId`, `docsUrl`, `suppressed.byRule`), in baselines and in the generated rules table; template rules stay `vue/<rule>` and dead code `knip/<type>`. The 1.x IDs (`no-eval`, `vue-doctor/no-eval`) still work in `rules`, `ignore.rules` and `vue-doctor-disable*` comments, but print one deprecation warning per distinct ID per run naming the replacement. `rules`/`ignore.rules` also accept groups such as `vue-doctor/security/*`, and an ID that matches no rule now warns instead of silently doing nothing. A bare `vue-doctor/<rule>` suppression no longer also silences the `vue/<rule>` template rule of the same name; list both.
  - **Breaking:** the score is now versioned (`scoreVersion: 2`) and security findings cap it: a high-confidence security error (for example `no-eval`) caps the overall score at 50, and a critical secret (`no-secrets-in-client-code` at `error` severity) at 30, so scores can drop. The unique-rule penalty itself is unchanged. New: per-category sub-scores and "Fixing X gains +N" impact hints in the text output (top 3) and in the JSON report (`projects[].score` now also has `rawScore`, `cap`, `categories` and `impact`; the report root has `scoreVersion`). `--score` still prints a single integer and `--min-score`/`gate.minScore` compare against the capped score. See the new Scoring guide.
  - New `--format sarif` writes a SARIF 2.1.0 log for GitHub code scanning (`github/codeql-action/upload-sarif`): one run per project, rules with CWE tags and `security-severity` from rule metadata, stable `partialFingerprints`, baseline state, and deterministic truncation at GitHub's 25,000-results limit. See the new "GitHub code scanning" guide.
  - Monorepos: knip now runs once for the whole monorepo (findings are split per project by file path) and projects are scanned concurrently (at most half the CPUs, max 4), with output printed per project in a fixed order. A monorepo root that is itself a Vue/Nuxt app (e.g. Nuxt app with only `docs` in `pnpm-workspace.yaml`) is now scanned as a project next to its workspaces, without the files of those workspaces; previously only the workspaces were scanned. `projects[].root` in the JSON report is now relative to the scanned directory (`.` for the project at it) instead of the working directory.
  - New `--format github` prints GitHub Actions workflow commands (`::error file=...,line=...,title=<rule id>::message`), so findings appear as annotations on the changed lines of a pull request, also on fork PRs where SARIF upload is not permitted. Low-confidence warnings are notices, values are escaped so a finding can never inject another workflow command, and a final notice says how many findings exist because GitHub shows at most 10 annotations per level per step. See the new "GitHub annotations" guide.
  - Agent prompts are richer and safe to paste: `findings[].agentPrompt` is now a plain-text prompt with rule, location range, problem, the rule's guidance, constraints and a verify command (`npx @remylagerweij/vue-doctor <root> --diff --format json`). New `projects[].ruleGroups[]` carries one prompt per rule with several findings (locations capped at 10, then "and N more"). Token-like values are masked, and secret findings never include code frames in prompts.
  - New `--format markdown`: a summary (score with cap note, category sub-scores, biggest improvements, counts, baseline, skipped analyzers; per project for monorepos) followed by findings grouped by rule, capped deterministically and kept under GitHub's 65,536-character comment limit. Messages, paths and project names are escaped (HTML, Markdown, `@mentions`, `#123` references, autolinks), links are only built from trusted docs URLs, and Security findings never include source. `--github-summary` now writes this Markdown to `GITHUB_STEP_SUMMARY` (previously unescaped, and only for the text format).
  - **Breaking:** the secrets rule is reworked and split in two. `no-secrets-in-client-code` is replaced by `vue-doctor/security/no-hardcoded-secret` (`error`, high confidence, `critical`: credentials in the formats of OpenAI, Anthropic, Google, GitHub, GitLab, Slack, Stripe live keys, Supabase `service_role` (anon keys do not fire), AWS access key IDs, SendGrid, npm, Hugging Face and PEM private keys, derived from gitleaks) and `vue-doctor/security/no-secret-named-literal` (`warning`: a secret-named variable, property, assignment, class field or default parameter such as `apiKey`, `API_SECRET`, `x-api-key` or `password` holding a random-looking literal, plus provider keys committed in `server/`, `*.config.*` and test files). Both scan every string, object property, assignment, template literal and default parameter, split names correctly in camelCase, snake_case, SCREAMING_CASE and kebab-case (`apiKey` and `author` are no longer misjudged), and ignore placeholders, env lookups and public keys. The old ID still works in `rules`, `ignore.rules` and suppression comments with a deprecation warning and selects both new rules. A leaked provider key now caps the score at 30 and fails `--fail-on error`. Messages name the provider and the variable, never the value, and findings of secret rules no longer carry a `codeFrame` in the JSON report.
  - **Breaking:** the placeholder rule `vue-doctor/security/no-v-html` (it only matched the literal `<script>alert`) and `vue/no-v-html` (which flagged every `v-html`, even sanitised) are replaced by one real rule, `vue-doctor/security/no-unsafe-html-sink` (CWE-79, OWASP A03, warning, medium confidence: whether the value is attacker-controlled is not knowable statically). It reports unsanitised HTML in templates (`v-html`, `:innerHTML.prop`, `v-bind="{ innerHTML }"`) and in scripts (`el.innerHTML = x`, `outerHTML`, `insertAdjacentHTML`, `setHTMLUnsafe`, `createContextualFragment`, `document.write`, `h(tag, { innerHTML })`, Vue 2 `domProps: { innerHTML }`, JSX `innerHTML`/`v-html`/`dangerouslySetInnerHTML`). String literals, templates without interpolation, direct sanitizer calls (`DOMPurify.sanitize(x)`, `sanitizeHtml(x)`, `$sanitize(x)`, `filterXSS(x)`) and, in scripts, `const` bindings initialised with one are not reported; a variable is never trusted because of its name. The old IDs (`no-v-html`, `vue-doctor/no-v-html`, `vue-doctor/security/no-v-html`, `vue/no-v-html`) keep working in `rules`, `ignore.rules` and suppression comments as deprecated aliases of the new rule. Expect new findings for `innerHTML` and similar sinks.
  - **Breaking:** the HTML report is rebuilt as `--format html` (`vue-doctor . --format html --output report.html`): one self-contained file (no external requests) built from the report@2 model with light/dark themes, every finding (paginated) with filters (severity, category, rule, project, search, new only), code frames with line numbers, copyable `file:line`, docs links and collapsible AI fix prompts; escaped, with a strict Content-Security-Policy, and no code frames for Security findings. `--report` no longer writes `vue-doctor-report.html` into the scanned project: it is deprecated, prints a warning and writes the report to a private temporary directory (the path is printed). See the new "HTML report" guide.
  - New secret-exposure rules, plus a new analyzer for them. "Project checks" (`engine: "fs"`, `defineFsRule`) run rules over project files with `git ls-files` (directory walk outside git), appear as `project` in progress, `timings` and the cache, and skip with `projectChecks: false` in `diagnose()`. New warnings: `vue-doctor/security/no-committed-env` (tracked `.env` files: always `*.local`, otherwise only with secret-looking values), `vue-doctor/security/no-secret-in-public-env-file` (`VITE_*`/`NUXT_PUBLIC_*`/`PUBLIC_*` variables named like secrets in `.env*`), `vue-doctor/security/no-secret-in-public-env` (the same names read via `import.meta.env`, `process.env` or `useRuntimeConfig().public`) and `vue-doctor/nuxt/no-secret-in-public-runtime-config` (secrets in `runtimeConfig.public` or `app.config`). Findings never contain values. `nuxt-no-process-env-in-client` no longer reports `process.env.NODE_ENV`, test files or `server/` sub-directories like `tasks`. `vue-doctor-disable` comments also work with `#` in `.env` files. The JSON report's `skipped[].tool` can now be `vue-doctor`, and the cache format changed (one-time cold run).
  - New rule `vue-doctor/security/no-llm-sdk-in-client` (warning, high confidence, CWE-522/CWE-200, OWASP A05): LLM provider SDKs imported in client code (`openai`, `@anthropic-ai/sdk`, `@google/generative-ai`, `@google/genai`, `@ai-sdk/<provider>`, `groq-sdk`, `@mistralai/mistralai`, `cohere-ai`, ...), `dangerouslyAllowBrowser: true`, and `fetch`/`$fetch`/`axios`/`ky` calls to provider API hosts all ship the API key to every visitor. Server code (`server/`, `*.server.*`, config files), tests, type-only imports, `@ai-sdk/vue` and requests to your own routes are not reported.
  - New XSS, URL and code-sink rules (Security, all `warning`, so they never fail `--fail-on error` on their own): `vue-doctor/security/no-javascript-url` (CWE-79, high confidence: literal `javascript:` URLs such as `href="javascript:void(0)"`, `` `javascript:${x}` ``, `"javascript:" + x`, in templates and scripts; blocklist comparisons like `url.startsWith("javascript:")` are not reported), `vue-doctor/security/no-user-controlled-url` (CWE-79/601, medium: route query/params, stripped `location.hash`/`search`, `window.name` and `URLSearchParams` values reaching `:href`/`:src`/`:action`/`:formaction`, `location.href`/`assign`/`replace`, `window.open`, `el.href`/`src`; silenced by a validator call, `new URL(x)` or a `startsWith("/")` check, and not reported behind a literal prefix such as `` `/search?q=${q}` ``), `vue-doctor/security/no-dynamic-code` (CWE-95, medium: `new Function(x)`, string `setTimeout`/`setInterval`, Vue runtime `compile(x)` and non-literal `template:` options; `eval()` stays under `no-eval`, so nothing is reported twice), `vue-doctor/security/postmessage-origin-check` (CWE-346, medium: `message` listeners that read `event.data` without `event.origin`/`event.source`, and `postMessage(sensitiveData, "*")`) and `vue-doctor/security/no-token-in-web-storage` (CWE-922, medium: tokens, JWTs and session ids written to `localStorage`/`sessionStorage`, `useLocalStorage`/`useStorage` and Pinia `persist`; CSRF and design tokens are ignored). `vue/no-template-target-blank` was already enabled. Expect new findings.
  - New opt-in dependency audit: `--audit` (or `audit.enabled` in the config) reads `package-lock.json`/`npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock` (classic and Berry) or the text `bun.lock` (the monorepo root lockfile for workspaces), asks OSV.dev which installed versions have known vulnerabilities and reports each on the lockfile as `vue-doctor/supply-chain/vulnerable-dependency` (new Supply Chain category, `warning`, CWE-1395, OWASP A06:2021; GHSA/CVE IDs, highest severity and fixed version in the message). It sends only package names and versions, caches answers for 24 hours in the cache directory, is skipped with a reason (`audit` in `skipped`, tool `osv.dev`) when `--offline`/`VUE_DOCTOR_OFFLINE=1` is set or OSV cannot be reached, and makes no network call at all unless enabled. The `vue-doctor/security` preset also keeps Supply Chain findings. New `audit` analyzer in `diagnose()` (`audit`, `auditFetch` options). See the new "Dependency audit" guide.
  - New "Supply Chain" category (own sub-score) with three project-check rules, plus a public-folder rule. `vue-doctor/supply-chain/lockfile-integrity` (warning) reports a project with dependencies and no lockfile (looked up in the monorepo root too), lockfiles of several package managers side by side, and lockfile packages resolved from a host other than the configured registry (`registry.npmjs.org`; `.npmrc` / `.yarnrc.yml` registries are respected); `vue-doctor/supply-chain/no-remote-dependency-spec` reports git, `http://` and tarball dependency specs (git specs pinned to a full commit hash are fine); `vue-doctor/supply-chain/no-dependency-install-scripts` (low confidence) lists direct dependencies with install scripts. `vue-doctor/nuxt/no-sensitive-public-file` reports files in `public/` (and Nuxt `static/`) that are deployed publicly: `.env*`, private keys, database dumps, source maps, backups, logs, `.DS_Store` and `.git/`, including untracked and git-ignored ones. Expect new findings, notably for projects that do not commit a lockfile.

## 1.1.2

### Patch Changes

- 73c1594: Add hint to CLI output when run without --verbose or --json flags to show users how to get detailed diagnostics.

## 1.1.1

### Patch Changes

- 9dfd21a: Add Antigravity rules, skills, and workflows configuration

## 1.1.0

### Minor Changes

- 3310823: feat: implement advanced Vue ecosystem AST rules for Pinia and Vue Router. Added rules `pinia-no-destructure`, `pinia-no-watch-store`, `router-no-string-push`, and `router-no-async-guard-without-next` to catch common reactivity and architectural issues.

## 1.0.1

### Patch Changes

- 5e0f95f: fix: add `--force` cli flag, export missing `noEval` security rule, and resolve `no-giant-component` AST line count false-positives
