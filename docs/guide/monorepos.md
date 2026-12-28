# Monorepos

Run Vue Doctor from the repository root to scan every Vue, Nuxt and Nitro workspace in one go:

```bash
vue-doctor                          # asks which workspaces to scan; all of them with -y, in CI or without a terminal
vue-doctor --project web,@acme/api  # some of them: package name, directory name or path
```

npm, pnpm, yarn and Bun workspaces are read from the root `package.json` or `pnpm-workspace.yaml`. The root itself is scanned too when its own `package.json` depends on Vue, Nuxt or Nitro.

## Which workspaces are scanned

| Workspace | Scanned as |
| --- | --- |
| Depends on `vue`, `nuxt` or a Vue library | Vue, Nuxt, Vite, Quasar or Vue CLI |
| Depends on `nitropack` or `nitro`, without Vue or another UI framework | Nitro |
| Anything else (TypeScript packages, CSS, config) | Not scanned |

The scan names the workspaces it leaves out:

```txt
Skipped 3 workspaces without Vue, Nuxt or Nitro: @acme/db, @acme/contracts, @acme/tsconfig
```

A workspace's framework comes from its own dependencies and config files, or from the root `package.json`, never from a sibling. Tools with "vue" in their name (`vue-tsc`, `@vue/test-utils`, `eslint-plugin-vue`, Vue Doctor itself) do not make a package a Vue project.

A name in `--project` that matches no scanned workspace is a usage error (exit code 2).

## Nitro servers

A standalone Nitro server has no Vue code, so the Vue, Nuxt, accessibility and bundle rules do not run on it. The [server rules](/rules/server/require-input-validation), the security rules, the dependency checks and dead code detection do. `api/`, `routes/`, `middleware/`, `handlers/`, `plugins/`, `utils/` and `tasks/` at the project root or in `src/` count as server code, like they do in `server/`.

## Config and baseline per workspace

Every workspace is a project of its own:

- `vue-doctor.config.*` is read from the workspace's directory. A config at the repository root applies to the root project only; workspaces do not inherit it.
- `baseline` in that config is relative to the workspace. `vue-doctor baseline` at the root writes one baseline per workspace.
- Each workspace has its own score, and its own `gate` decides whether it passes. The exit code is that of the worst project.
- Dead code detection runs once for the whole monorepo and reads the [knip configuration](/guide/configuration#dead-code-detection) at the root.

## In CI

`vue-doctor ci run` and the [GitHub Action](/guide/ci) work the same way at the root. On a pull request, workspaces without changed files are left out. The `score` output is that of the lowest-scoring project, compared with the same project on the base branch.

```yaml
- uses: remylagerweij/vue-doctor@v2
  with:
    project: web,api # optional; default: every Vue, Nuxt or Nitro workspace
```
