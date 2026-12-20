---
"@remylagerweij/vue-doctor": minor
---

Implement faster worker-pooled template linting, unified `.gitignore` matching, incremental `--watch` mode, `explain <rule>` command, and safe verbose code frames:

- **Worker-pooled ESLint template pass**: Extracted shared flat-config/lint core (`eslint-vue-core.ts`) and added a `worker_threads` worker (`eslint-worker.ts`) to shard batches across up to 4 workers with per-batch timeouts when scanning >24 `.vue` files from the built bundle, preserving deterministic diagnostic ordering and in-process fallback.
- **Unified `.gitignore` matcher**: Added `gitignore.ts` supporting root and nested `.gitignore` files, comments, trailing `/` directory patterns, leading `/` anchored patterns, `*`/`**`/`?`/`[...]` globs, and `!` negation overrides, wired into both `runEslintVue` and `listProjectSourceFiles`.
- **Incremental `--watch` mode**: Added `-w, --watch` flag and `watchProject` (`commands/watch.ts`) with recursive watching, ignore filters, ~150ms debouncing, `AnalysisCache` reuse, and concise score/error/warning delta output.
- **`explain <rule>` command**: Added dedicated lazy-loaded `commands/explain.ts` supporting canonical IDs, bare IDs, `vue/*`, and 1.x aliases via `findRuleMeta`, formatted metadata (including frameworks, CWE/OWASP, guidance, docs URL), `--json` output, and exit code 2 for unknown rules.
- **Verbose code frames**: Added safe compact code-frame previews in `--verbose` terminal output while skipping code frames whenever secret/env rules or `maskSecrets` apply.
