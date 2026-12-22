---
"@remylagerweij/vue-doctor": minor
---

Monorepo root scans, standalone Nitro servers, and fixes from running 2.4.0 on a production monorepo.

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
