# Design: per-path rule exceptions and knip options

Status: `overrides` is implemented (see the [configuration guide](/guide/configuration#per-path-exceptions)); the `knip` key is not added.

## Problem

Two exceptions cannot be written down in `vue-doctor.config.*` today:

1. **One rule off for some files.** `ignore.rules` drops a rule everywhere, `ignore.files` drops a file for every rule. A project that bans inline suppressions has to baseline findings it accepts on purpose, and a baseline is meant to shrink.
2. **Knip options**, such as `ignoreExportsUsedInFile` or extra entries.

## Per-path rules: `overrides`

```ts
export default defineConfig({
  rules: { "vue-doctor/server/auth-missing": "error" },
  overrides: [
    {
      files: ["server/api/public/**", "server/api/health.get.ts"],
      rules: { "vue-doctor/server/auth-missing": "off" },
      reason: "Public endpoints",
    },
  ],
});
```

ESLint, Oxlint, Biome and Prettier all call this `overrides`, or shape it like this, so the semantics are known:

- `files` uses the globs of `ignore.files`, relative to the project.
- `rules` takes a severity, with the same keys as the top-level `rules` (IDs, groups, 1.x aliases with a warning).
- Entries apply in order; the last one that matches a finding's file and rule wins. `ignore` still wins over everything.
- `reason` is optional text for the reader.

**First version: severities only.** An entry with rule options (`["warn", {...}]`) is a config error. Options are read while a rule runs, and both linters get one rule configuration per run, so options per path would need a run per entry. A severity can be changed on the finding afterwards.

**Where it applies.** After the analyzers have reported and before suppressions, baseline, score and gate, next to `ignore.files`. That one place covers every analyzer (oxlint, templates, knip, project checks) and keeps the overrides out of the lint cache key. Two consequences:

- `off` in an override does not save the rule's running time.
- An override cannot turn on a rule that is off by default, because it never ran. When an entry gives a severity to a preview that `rules` does not enable, the config is rejected with that explanation instead of doing nothing.

**Checks.** An unknown rule ID warns, as in `rules`. An entry whose `files` match no scanned file warns on a full scan, so stale exceptions surface; not with `--diff`, where that is normal.

**Alternatives considered.** `ignore: [{ files, rules }]` is shorter, but changes the type of an existing key and cannot lower an error to a warning. A per-rule `exclude` option scatters one exception for a folder over many rules.

## Knip options: no pass-through

Knip already reads its own configuration when Vue Doctor runs it, and that configuration is part of the cache key. `{"ignoreExportsUsedInFile": true}` in `knip.json` removes those findings today; this was undocumented, and is now described under [dead code detection](/guide/configuration#dead-code-detection).

A `knip` key in `vue-doctor.config.*` would be a second place for the same settings, with a merge order to explain, and would tie our config schema to knip's versions. In a monorepo it would also be ambiguous: knip runs once at the root, while Vue Doctor's config belongs to a workspace.

Proposal: do not add it. With `overrides`, `"knip/exports": "off"` for a folder covers the remaining case.
