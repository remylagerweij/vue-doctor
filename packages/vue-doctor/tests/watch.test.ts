import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatWatchDelta, shouldWatchFile, watchProject } from "../src/commands/watch.js";
import type { DiagnoseResult } from "../src/core/diagnose.js";
import { runCliInProcess } from "./support/run-cli-in-process.js";

const makeResult = (overrides: Partial<DiagnoseResult> = {}): DiagnoseResult => ({
  project: {
    rootDirectory: "/tmp/demo",
    projectName: "demo",
    vueVersion: "^3.5.0",
    framework: "vite",
    hasTypeScript: true,
    sourceFileCount: 2,
  },
  diagnostics: [],
  suppressed: { count: 0, byRule: {} },
  foreignDirectives: 0,
  score: 100,
  label: "Great",
  scoreVersion: 2,
  rawScore: 100,
  scoreCap: null,
  categoryScores: [],
  impact: [],
  skipped: [],
  timings: { lint: 5, total: 10 },
  isDiffMode: false,
  includePaths: [],
  offline: false,
  ...overrides,
});

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("shouldWatchFile", () => {
  it("watches Vue, JS/TS source files and project configuration files", () => {
    expect(shouldWatchFile("src/App.vue")).toBe(true);
    expect(shouldWatchFile("src\\components\\Button.tsx")).toBe(true);
    expect(shouldWatchFile("./composables/useAuth.ts")).toBe(true);
    expect(shouldWatchFile("utils/helper.mjs")).toBe(true);
    expect(shouldWatchFile("package.json")).toBe(true);
    expect(shouldWatchFile("tsconfig.app.json")).toBe(true);
    expect(shouldWatchFile(".gitignore")).toBe(true);
    expect(shouldWatchFile(".env.local")).toBe(true);
    expect(shouldWatchFile("vue-doctor.config.ts")).toBe(true);
    expect(shouldWatchFile("nuxt.config.ts")).toBe(true);
  });

  it("ignores node_modules, .git, dist, .nuxt, .output, coverage, and temp/non-source files", () => {
    expect(shouldWatchFile("node_modules/vue/index.js")).toBe(false);
    expect(shouldWatchFile("packages/web/node_modules/pkg/a.vue")).toBe(false);
    expect(shouldWatchFile(".git/index")).toBe(false);
    expect(shouldWatchFile("dist/cli.js")).toBe(false);
    expect(shouldWatchFile(".nuxt/types/app.d.ts")).toBe(false);
    expect(shouldWatchFile(".output/server/index.mjs")).toBe(false);
    expect(shouldWatchFile("coverage/lcov.info")).toBe(false);
    expect(shouldWatchFile("src/App.vue.swp")).toBe(false);
    expect(shouldWatchFile("src/App.vue.tmp")).toBe(false);
    expect(shouldWatchFile(".DS_Store")).toBe(false);
    expect(shouldWatchFile("README.md")).toBe(false);
    expect(shouldWatchFile("src/styles.css")).toBe(false);
    expect(shouldWatchFile(null)).toBe(false);
    expect(shouldWatchFile("")).toBe(false);
  });
});

describe("formatWatchDelta", () => {
  it("formats initial scan metrics with singular/plural labels", () => {
    expect(formatWatchDelta(null, { score: 92, errors: 1, warnings: 2 })).toBe(
      "Score: 92 — 1 error, 2 warnings",
    );
  });

  it("formats improvements and regressions with signed deltas", () => {
    expect(
      formatWatchDelta({ score: 80, errors: 2, warnings: 3 }, { score: 88, errors: 1, warnings: 3 }),
    ).toBe("Score: 88 (+8) — 1 error (-1), 3 warnings");

    expect(
      formatWatchDelta({ score: 95, errors: 0, warnings: 1 }, { score: 85, errors: 1, warnings: 4 }),
    ).toBe("Score: 85 (-10) — 1 error (+1), 4 warnings (+3)");
  });

  it("reports no change when score and finding counts are identical", () => {
    expect(
      formatWatchDelta({ score: 90, errors: 0, warnings: 2 }, { score: 90, errors: 0, warnings: 2 }),
    ).toBe("Score: 90 (no change) — 0 errors, 2 warnings");
  });

  it("accepts DiagnoseResult objects directly", () => {
    const first = makeResult({
      score: 75,
      diagnostics: [
        {
          filePath: "src/A.vue",
          plugin: "vue-doctor",
          rule: "security/no-eval",
          severity: "error",
          message: "no eval",
          help: "",
          line: 1,
          column: 1,
          category: "Security",
        },
      ],
    });
    const second = makeResult({ score: 100, diagnostics: [] });
    expect(formatWatchDelta(first, second)).toBe("Score: 100 (+25) — 0 errors (-1), 0 warnings");
  });
});

describe("watchProject", () => {
  it("debounces file events, ignores excluded directories, and stops cleanly on abort", async () => {
    let listener: ((eventType: string, filename: string | Buffer | null) => void) | undefined;
    const closeSpy = vi.fn();
    const fakeWatch = vi.fn((_dir: unknown, _opts: unknown, cb: any) => {
      listener = cb;
      const emitter = new EventEmitter() as unknown as fs.FSWatcher;
      emitter.close = closeSpy;
      return emitter;
    }) as unknown as typeof fs.watch;

    const diagnoseFn = vi
      .fn()
      .mockResolvedValueOnce(makeResult({ score: 80 }))
      .mockResolvedValueOnce(makeResult({ score: 95 }));

    const controller = new AbortController();
    const results: Array<{ score: number; initial: boolean; changedFiles: string[] }> = [];

    const watchPromise = watchProject("/tmp/demo-watch", {
      debounceMs: 25,
      signal: controller.signal,
      diagnoseFn,
      watchFn: fakeWatch,
      onResult: (res, meta) => {
        results.push({ score: res.score, ...meta });
        if (!meta.initial) controller.abort();
      },
    });

    await vi.waitFor(() => expect(diagnoseFn).toHaveBeenCalledTimes(1));
    expect(fakeWatch).toHaveBeenCalledWith(path.resolve("/tmp/demo-watch"), { recursive: true }, expect.any(Function));

    // Ignored paths must not schedule a re-scan.
    listener?.("change", "node_modules/pkg/index.js");
    listener?.("change", ".git/HEAD");
    listener?.("change", "dist/app.js");
    listener?.("change", ".nuxt/types.d.ts");
    listener?.("change", ".output/server.mjs");

    // Rapid edits within debounce window coalesce into one scan.
    listener?.("change", "src/App.vue");
    listener?.("change", "src/Helper.ts");

    await watchPromise;
    expect(diagnoseFn).toHaveBeenCalledTimes(2);
    expect(results).toEqual([
      { score: 80, initial: true, changedFiles: [] },
      { score: 95, initial: false, changedFiles: ["src/App.vue", "src/Helper.ts"] },
    ]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("re-runs diagnose reusing AnalysisCache when a real Vue file changes", async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vdoc-watch-real-")));
    tempDirs.push(dir);
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "watch-fixture", private: true, dependencies: { vue: "^3.5.0" } }),
    );
    fs.writeFileSync(
      path.join(dir, "Keep.vue"),
      `<script setup>\nconst msg = "ok";\n</script>\n<template><p>{{ msg }}</p></template>\n`,
    );
    fs.writeFileSync(
      path.join(dir, "Edit.vue"),
      `<script setup>\nconst x = eval("1");\n</script>\n<template><p>{{ x }}</p></template>\n`,
    );

    const controller = new AbortController();
    const seen: DiagnoseResult[] = [];

    const watchPromise = watchProject(dir, {
      deadCode: false,
      debounceMs: 50,
      signal: controller.signal,
      onResult: (res, meta) => {
        seen.push(res);
        if (!meta.initial) controller.abort();
      },
    });

    await vi.waitFor(() => expect(seen.length).toBe(1), { timeout: 30_000 });
    expect(seen[0].cache?.misses.lint).toBe(2);

    fs.writeFileSync(
      path.join(dir, "Edit.vue"),
      `<script setup>\nconst x = 1;\n</script>\n<template><p>{{ x }}</p></template>\n`,
    );

    await watchPromise;
    expect(seen).toHaveLength(2);
    expect(seen[1].cache?.hits.lint).toBeGreaterThanOrEqual(1);
    expect(seen[1].score).toBeGreaterThan(seen[0].score);
  }, 60_000);

  it("rejects invalid CLI combinations with --watch", async () => {
    const fixRun = await runCliInProcess(["--watch", "--fix"]);
    expect(fixRun.exitCode).toBe(2);
    expect(fixRun.stderr).toContain("--watch cannot be combined with --fix");

    const jsonRun = await runCliInProcess(["--watch", "--json"]);
    expect(jsonRun.exitCode).toBe(2);
    expect(jsonRun.stderr).toContain("--watch only supports text output");
  });
});
