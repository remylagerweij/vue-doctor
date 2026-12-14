---
"@remylagerweij/vue-doctor": minor
---

- Fix 5 fuzzer-discovered defects across supply-chain manifest/lockfile parsing and secret heuristics: strip leading UTF-8 BOMs in shared manifest, lockfile, and config readers; index JSON key lines in a single linear pass via `buildKeyLineIndex` (`no-remote-dependency-spec`, `no-dependency-install-scripts`); eliminate quadratic regex backtracking on repeated `<` characters and cap oversized value inspection in `secrets/primitives.ts` and `secrets/heuristics.ts`.
- Surface Oxlint JS plugin host errors via `onHostError` in `runOxlint`, record errored files in `skipped` so `--strict` catches them and `report@2` exposes them, and skip persisting empty cache entries for host-errored files.
- Calibrate `correctness/no-direct-dom-manipulation` to allow static `document.createElement(tag)` calls for programmatic non-template elements (`a`, `canvas`, `textarea`, `script`, `style`, `link`, `img`, `iframe`, `audio`, `video`) while keeping template/layout elements and dynamic tags flagged.
- Add a labeled precision sampling harness (`packages/vue-doctor/scripts/benchmark/precision.mjs`, `benchmarks/precision.json`) enforcing `< 1%` false-positive rate for `error` rules and `< 5%` for `warning` rules.
