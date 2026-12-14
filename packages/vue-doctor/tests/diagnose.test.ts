import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { EXIT_CODES, evaluateGate } from "../src/core/gate.js";
import { diagnose, NoVueDependencyError } from "../src/index.js";
import { ruleIdOf } from "../src/plugin/rule-ids.js";
import { buildReport } from "../src/report/build-report.js";

const PACKAGE_DIRECTORY = path.resolve(import.meta.dirname, "..");
const FIXTURES_DIRECTORY = path.join(PACKAGE_DIRECTORY, "tests", "fixtures");
const BASIC_VUE_DIRECTORY = path.join(FIXTURES_DIRECTORY, "basic-vue");
const CLI_PATH = path.join(PACKAGE_DIRECTORY, "dist", "cli.js");

const ruleCounts = (diagnostics: { plugin: string; rule: string }[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const diagnostic of diagnostics) {
    const key = ruleIdOf(diagnostic);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
};

describe("diagnose()", () => {
  it("returns project info, scored diagnostics and timings", async () => {
    const result = await diagnose(BASIC_VUE_DIRECTORY);

    expect(result.project.vueVersion).toBeTruthy();
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(typeof result.label).toBe("string");
    expect(result.timings.total).toBeGreaterThan(0);
    expect(Array.isArray(result.skipped)).toBe(true);
  });

  it("reports progress events for every analyzer it runs", async () => {
    const events: string[] = [];
    await diagnose(BASIC_VUE_DIRECTORY, {
      deadCode: false,
      onProgress: (event) => events.push(`${event.type}:${event.analyzer}`),
    });

    expect(events).toContain("start:lint");
    expect(events).toContain("start:template");
    expect(events).not.toContain("start:dead-code");
  });

  it("throws NoVueDependencyError for non-Vue projects unless forced", async () => {
    await expect(diagnose(PACKAGE_DIRECTORY, { lint: false, deadCode: false })).rejects.toBeInstanceOf(
      NoVueDependencyError,
    );
    await expect(
      diagnose(PACKAGE_DIRECTORY, { lint: false, deadCode: false, force: true }),
    ).resolves.toBeDefined();
  });

  it("produces the same findings as the CLI", async () => {
    const apiResult = await diagnose(BASIC_VUE_DIRECTORY);
    const cli = spawnSync(process.execPath, [CLI_PATH, BASIC_VUE_DIRECTORY, "-y", "--json"], {
      encoding: "utf-8",
    });
    const cliReport = JSON.parse(cli.stdout);

    // Report rule IDs are canonical (vue-doctor/<category>/<rule>, vue/<rule>, knip/<type>).
    const findings = (cliReport.projects[0].findings as { ruleId: string }[]).map(({ ruleId }) => ({
      plugin: "",
      rule: ruleId,
    }));

    expect(ruleCounts(findings)).toEqual(ruleCounts(apiResult.diagnostics));
  });
});

describe("package entry point", () => {
  it("has no side effects when imported", () => {
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(path.join(PACKAGE_DIRECTORY, "dist", "index.js")).href)});`],
      { encoding: "utf-8" },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
  });
});

describe("diagnose() with a relative directory", () => {
  it("resolves it against the cwd and runs every analyzer", async () => {
    const relative = path.relative(process.cwd(), BASIC_VUE_DIRECTORY);
    const result = await diagnose(relative, { deadCode: false });
    expect(result.skipped).toEqual([]);
    expect(result.project.rootDirectory).toBe(BASIC_VUE_DIRECTORY);
  }, 60_000);
});

describe("diagnose() host error surfacing and caching", () => {
  const temporaryDirectories: string[] = [];

  afterEach(() => {
    for (const directory of temporaryDirectories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("records oxlint host errors in skipped, fails --strict, exposes them in report@2 and never caches errored files as clean", async () => {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vdoc-diagnose-host-err-")));
    temporaryDirectories.push(directory);
    fs.mkdirSync(path.join(directory, "node_modules"));
    fs.mkdirSync(path.join(directory, "src"));
    fs.writeFileSync(
      path.join(directory, "package.json"),
      JSON.stringify({ name: "host-error-project", dependencies: { vue: "^3.5.0" } }),
    );
    fs.writeFileSync(path.join(directory, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: {} }));
    fs.writeFileSync(
      path.join(directory, "src", "deep.ts"),
      `export const value = ${Array.from({ length: 3600 }, (_unused, index) => `"s${index}"`).join(" + ")};\n`,
    );
    fs.writeFileSync(path.join(directory, "src", "ok.ts"), "export const ok = 1;\n");

    const cold = await diagnose(directory, { templateLint: false, deadCode: false, projectChecks: false });
    expect(cold.skipped).toHaveLength(1);
    expect(cold.skipped[0].analyzer).toBe("lint");
    expect(cold.skipped[0].reason).toContain("src/deep.ts");
    expect(cold.skipped[0].reason).toContain("Error running JS plugin");
    expect(cold.cache?.misses.lint).toBe(2);
    expect(evaluateGate([cold], { strict: true }).exitCode).toBe(EXIT_CODES.analyzerFailure);

    const report = buildReport([{ directory, result: cold }], { version: "0.0.0", generatedAt: null, scanDirectory: directory });
    expect(report.projects[0].skipped).toEqual([
      { tool: "oxlint", reason: cold.skipped[0].reason },
    ]);

    // Second run: ok.ts is cached, deep.ts was NOT cached as clean so it runs again and still surfaces the host error.
    const warm = await diagnose(directory, { templateLint: false, deadCode: false, projectChecks: false });
    expect(warm.cache?.hits.lint).toBe(1);
    expect(warm.cache?.misses.lint).toBe(1);
    expect(warm.skipped).toHaveLength(1);
    expect(warm.skipped[0].reason).toContain("src/deep.ts");
    expect(evaluateGate([warm], { strict: true }).exitCode).toBe(EXIT_CODES.analyzerFailure);
  }, 60_000);
});
