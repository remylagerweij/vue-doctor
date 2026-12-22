# Configuration

Vue Doctor works without configuration.

Put one config file in the project root: `vue-doctor.config.ts` (or `.mts`, `.js`, `.mjs`, `.json`), or a `vueDoctor` key in `package.json`. Parent directories are never searched.

```ts
// vue-doctor.config.ts
import { defineConfig } from "@remylagerweij/vue-doctor";

export default defineConfig({
  extends: ["vue-doctor/recommended"], // or "vue-doctor/strict", "vue-doctor/security"
  rules: {
    "vue-doctor/architecture/no-giant-component": "off",
    "vue-doctor/security/no-unsafe-html-sink": "error",
  },
  ignore: { files: ["src/legacy/**"], rules: ["vue-doctor/correctness/no-prevent-default"] },
  gate: { failOn: "error", scope: "new", minScore: 70 },
  deadCode: true,
});
```

```json
{
  "$schema": "./node_modules/@remylagerweij/vue-doctor/schema/vue-doctor.schema.json",
  "ignore": { "files": ["src/legacy/**"] }
}
```

- `rules` sets a severity (`"off"`, `"warn"`, `"error"`) per rule. Rule IDs are `vue-doctor/<category>/<rule>`, `vue/<rule>` and `knip/<type>` (see [Rules](/rules/)); the 1.x forms still work but are deprecated.
- A rule that documents options takes them next to the severity: `["warn", { ... }]` (see [Rule options](#rule-options)).
- `gate`, `lint`, `deadCode`, `verbose`, `diff` and `diffLines` are defaults; command-line flags win. `diffLines` only applies to the scan command's `--diff` mode, not to `ci run` (see [changed lines](/guide/cli-usage#changed-files-and-changed-lines)).
- The config is validated: unknown keys and invalid values exit with code 2 and say what is wrong.
- `.ts`/`.js` configs are executed. Use JSON when scanning untrusted code.

## Per-path exceptions

`overrides` changes severities for some files, for example to accept a finding you decided on without a suppression comment:

```json
{
  "overrides": [
    {
      "files": ["server/api/public/**", "server/api/health.get.ts"],
      "rules": { "vue-doctor/server/auth-missing": "off" },
      "reason": "Public endpoints"
    }
  ]
}
```

- `files` takes the globs of `ignore.files`, relative to the project. `rules` takes severities with the same keys as the top-level `rules`; rule options cannot be set per path.
- Entries apply after `extends` and `rules`, in order; the last one that matches a finding's file and rule wins. `ignore` still wins over everything.
- An override changes findings after the analyzers ran: `off` does not save running time, and it cannot turn on an [off-by-default rule](#preview-rules) (that is a config error; enable the rule in `rules` first).
- A scan of the whole project warns about an entry whose `files` match nothing, so stale exceptions surface.

## Test files

Rules about shipped code do not run on test files: Nuxt rendering rules (`nuxt-no-window-in-ssr` and the other `vue-doctor/nuxt/*` rules except `security-headers` and `no-secret-in-public-runtime-config`), every `performance` and `bundle-size` rule, `no-direct-dom-manipulation`, `no-prevent-default`, the component-structure rules (`no-async-setup-without-suspense`, `prefer-defineProps-destructure`, `require-defineprops-types`, `require-emits-declaration`, `no-giant-component`, `no-nested-component-definition`), `router-no-string-push`, `server-no-console-in-handler` and the Composition API [preview rules](#preview-rules) (`no-instance-api-after-await`, `no-instance-api-in-async-callback`, `no-unowned-watcher`, `no-reactive-spread-return`, `no-setup-props-destructure`, `no-primitive-watch-source`) and the opt-in `accessibility` rules. Each rule's page says whether it checks test files. Security rules always run on them.

A test file is, relative to the project root: `*.spec.*`, `*.test.*`, `*.cy.*` and `*.e2e.*` scripts (and `*.spec.vue` / `*.test.vue`), anything under a `test/`, `tests/`, `__tests__/`, `__mocks__/`, `__fixtures__/`, `e2e/` or `cypress/` directory, and `vitest`, `playwright`, `cypress` and `jest` config files (including variants such as `vitest.component.config.ts`).

## Nuxt projects

Run `nuxi prepare` (or any `nuxi dev`/`build`) before scanning a fresh checkout. Knip reads Nuxt's auto-imports and path aliases from the generated `.nuxt/` directory; without it every page, component and composable looks unused. When a Nuxt project has no `.nuxt/`, Vue Doctor still reports duplicate exports but leaves out unused files, exports and types, and lists the dead-code analyzer as incomplete with a reminder to run `nuxi prepare`. That partial result is never cached.

Rules read `ssr` and the `ssr` of each `routeRules` entry from `nuxt.config` (statically: only literal keys and values count), so `nuxt-no-window-in-ssr` does not report pages that Nuxt never renders on the server.

## Dead code detection

The `knip/*` findings come from [knip](https://knip.dev), which reads its own configuration: `knip.json`, `knip.jsonc`, `knip.ts` or the `knip` key of `package.json`. Vue Doctor honours it, so set entries, ignores and options there. For example, to accept exports that are used in their own file:

```json
{
  "$schema": "https://unpkg.com/knip@6/schema.json",
  "ignoreExportsUsedInFile": true
}
```

In a monorepo knip runs at the repository root: put the file there and use its `workspaces` key for one workspace.

See the [configuration reference](/reference/config) for every key. For one-off exceptions prefer [inline suppression comments](/guide/suppressions).

## Rule options

Some rules accept options, listed under "Options" on their rule page. Give them next to the severity, on a single rule ID (not a `/*` group):

```json
{
  "rules": {
    "vue-doctor/server/require-input-validation": ["warn", { "validators": ["parseBody", "parseQuery"] }],
    "vue-doctor/server/auth-missing": ["warn", { "authFunctions": ["ensureAdmin"] }],
    "vue-doctor/security/no-unsafe-html-sink": ["error", { "sanitizers": ["sanitizeRichContent"] }]
  }
}
```

- An unknown option name or a value of the wrong type is a config error (exit code 2). Options given to a rule that takes none are ignored with a warning.
- On Nuxt and Nitro projects the server rules also learn from the project itself, and receive that as the same options: `server/utils` functions that read the session and throw a 401/403 become `authFunctions`, and the session cookie's SameSite from `nuxt.config` becomes `sessionCookieSameSite`. Lists you configure are added to what is found; other values you configure win.

## Preview rules

Some rules ship off by default while they collect feedback; their rule page says "Opt-in preview rule" and their default severity is `off`. Turn one on by naming it in `rules`:

```json
{
  "rules": {
    "vue-doctor/correctness/no-instance-api-after-await": "warn",
    "vue-doctor/reactivity/no-unowned-watcher": "error"
  }
}
```

- A key that names the rule enables it. A group key enables previews only for a category made entirely of previews, such as `"vue-doctor/accessibility/*": "warn"` (the accessibility rules, since 2.4.0). A group key such as `"vue-doctor/reactivity/*": "warn"`, or a broader key such as `vue-doctor/*`, changes the severity of the rules that already run, but does not switch previews on; `"off"` (single or group, later in `rules`) switches them off again.
- An enabled preview behaves like any other rule: its findings count towards the score and the gate, and `ignore` and suppression comments apply.

## Existing linters and formatters

Vue Doctor uses its own bundled `oxlint` and `eslint-plugin-vue` as internal AST analysis engines for `<script>` and `<template>` diagnostics. It checks for security, reactivity, SSR, performance and architectural issues rather than formatting or code style, so both engines run even on projects that use Prettier only, Biome, or no linter at all.

When a project has an ESLint config (`eslint.config.*`, `.eslintrc*`, `package.json#eslintConfig`) or Oxlint config (`.oxlintrc.json`, `oxlint.config.*`), Vue Doctor reads it statically (without executing project code) and honours:

- **Template rule options** on non-Security `vue/*` rules, such as `"vue/component-name-in-template-casing": ["error", "kebab-case"]` or `"vue/no-unused-vars": ["warn", { "ignorePattern": "^_" }]`.
- **Disabled rules** (`"off"` or `0`) for non-Security `vue/*` and `vue-doctor/*` rules (including rules inside `@nuxt/eslint` `.overrideRules({ ... })` or `@antfu/eslint-config` `vue.overrides`).
- **Precedence and security**: `vue-doctor.config.*` always wins over inferred linter settings, and `Security`, `Supply Chain` and `Server` rules can never be disabled by a foreign linter config.
