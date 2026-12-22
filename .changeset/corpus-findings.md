---
"@remylagerweij/vue-doctor": minor
---

Fix the false positives a scan of 1000 popular Vue repositories turned up, and make the score reflect how widespread a problem is.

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
