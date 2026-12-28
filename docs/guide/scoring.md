# Scoring

Every scan produces an overall score from 0 to 100, a sub-score per category and hints that show which fix helps most. The formula is versioned: the JSON report carries `scoreVersion` (currently `3`), and the version changes whenever the same findings would score differently.

## Formula (version 3)

```
spread  = min(1, findings / max(50, source files) / 0.05)
penalty = 4 × (0.5 + 0.5 × spread)    per rule with an error
          2 × (0.1 + 0.9 × spread)    per rule with a warning
base    = 100 - sum of penalties      // rounded, at least 0
overall = min(base, cap)
```

- **How widespread a rule is counts.** A rule reaches its full penalty when it has one finding per 20 source files. In a 1000-file project a warning rule costs 0.2 points for a single finding, 1.1 for 25 and 2 from 50 on, so partial progress shows in the score.
- **Errors weigh more, even when rare.** One error costs at least 2 points; an error rule costs at most 4.
- **Small projects** count as 50 files, so one finding in a five-file project is not treated as widespread.
- **Style preferences** cost a quarter: `vue/component-name-in-template-casing` and `vue-doctor/correctness/prefer-defineProps-destructure`.
- A rule that has both error and warning findings counts in both groups.
- In diff mode the changed files are the source files. `calculateScore(diagnostics)` without a `sourceFiles` option treats every rule as widespread.
- Only findings that are reported count: suppressed findings and findings hidden by config (`rules: "off"`, `ignore`) do not. Baseline findings still count; use `--gate new` to gate on new findings only.

The constants were calibrated on [1000 popular Vue repositories](https://github.com/remylagerweij/vue-doctor/blob/main/benchmarks/README.md): the middle half of them scores between 86 and 94 before caps.

### Changes from version 2

Version 2 charged a flat 1.5 points per error rule and 0.75 per warning rule. On the corpus that mostly measured project size (a large project hits more distinct rules) and put 93% of the repositories in "Great". Scores of version 2 and 3 are not comparable: re-check `--min-score` after upgrading. The CI score delta is left out when the cached base report uses another version.

## Labels

| Score | Label |
|-------|-------|
| 100 | Perfect |
| 90-99 | Great |
| 75-89 | Good |
| 50-74 | Needs work |
| 0-49 | Critical |

## Security caps

Security findings can keep a project that is otherwise clean from scoring well. A cap applies only if it lowers the score, and the strictest cap wins:

| Cap | Triggered by |
|-----|--------------|
| 30 | An `error` finding of a rule flagged `critical` in its metadata (exposed secrets: `vue-doctor/security/no-hardcoded-secret`) |
| 50 | An `error` finding of a Security rule with `high` confidence (for example `vue-doctor/security/no-eval`) |

Caps follow rule metadata, not a fixed list, and only look at errors: a Security rule that reports warnings never caps the score. `no-hardcoded-secret` (provider-format credentials in client code) is a high-confidence `error` by default, so a leaked key caps the score at 30. Google API keys are the exception: they are made for browsers (Maps, Firebase), so in client code they are reported by `no-secret-named-literal` as a warning unless the file uses Gemini. Its heuristic companion `no-secret-named-literal` (secret-named variables, and committed provider keys in server code) is a medium-confidence warning and does not cap unless you raise it to `error` with the `rules` config.

The text output says when a cap applied, and the JSON report has `score.rawScore` (before the cap) and `score.cap` (`{ value, reason, ruleId }` or `null`).

## Category sub-scores

The same penalty model is applied to the findings of each category (Security, Performance, Reactivity, ...), without caps. Only categories with findings appear, worst first, in the text output and in `score.categories` of the JSON report. The overall score is not an average of them.

```
  Security     97  1 error
  Performance  98  2 warnings
```

## Impact hints

For every rule with findings, Vue Doctor computes the exact change of the overall score if all its findings were fixed, caps included. Fixing the rule that causes a cap therefore shows the full jump (for example `+47`), while fixing a warning under a cap shows nothing because the score would not move.

The text output shows the top three:

```
  Fixing vue-doctor/security/no-eval gains +47
```

The JSON report lists every rule with a positive gain in `score.impact`, largest first: `[{ "ruleId": "vue-doctor/security/no-eval", "gain": 47 }]`.

## Gates and `--score`

`--min-score` and the `gate.minScore` config compare against the **overall score after caps**, per project. `--score` prints only that integer.
