import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runKnip } from "../src/utils/run-knip.js";

const BASIC_VUE_DIRECTORY = path.resolve(import.meta.dirname, "fixtures", "basic-vue");

const summarize = (diagnostics: { rule: string; filePath: string; message: string }[]): string[] =>
  diagnostics.map((d) => `${d.rule} ${d.filePath} ${d.message}`).sort();

let outsideRepoDirectory = "";

beforeAll(() => {
  outsideRepoDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "run-knip-"));
  fs.cpSync(BASIC_VUE_DIRECTORY, outsideRepoDirectory, { recursive: true });
});

afterAll(() => {
  fs.rmSync(outsideRepoDirectory, { recursive: true, force: true });
});

describe("runKnip", () => {
  it("reports every unused fixture source file as Dead Code with POSIX relative paths", async () => {
    const diagnostics = await runKnip(BASIC_VUE_DIRECTORY);

    expect(diagnostics).toHaveLength(12);
    for (const diagnostic of diagnostics) {
      expect(diagnostic).toMatchObject({
        plugin: "knip",
        rule: "files",
        category: "Dead Code",
        message: "Unused file",
      });
      expect(diagnostic.filePath).not.toContain("\\");
      expect(path.isAbsolute(diagnostic.filePath)).toBe(false);
    }
    expect(diagnostics.map((d) => d.filePath)).toContain("js-perf-issues.ts");
  });

  it("finds the same dead code when the project lives outside the repository", async () => {
    const inRepo = summarize(await runKnip(BASIC_VUE_DIRECTORY));
    const outside = summarize(await runKnip(outsideRepoDirectory));

    expect(inRepo.length).toBeGreaterThan(0);
    expect(outside).toEqual(inRepo);
  });

  it("does not report .d.ts declaration files as unused files", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vdoc-knip-dts-"));
    try {
      fs.cpSync(BASIC_VUE_DIRECTORY, dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "auto-imports.d.ts"), "export {};\n");
      fs.writeFileSync(path.join(dir, "env.d.ts"), "/// <reference types='vite/client' />\n");
      const diagnostics = await runKnip(dir);
      const dtsIssues = diagnostics.filter((d) => d.filePath.endsWith(".d.ts"));
      expect(dtsIssues).toHaveLength(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("honours the project's own knip configuration", async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vdoc-knip-config-")));
    try {
      const write = (file: string, content: string) => fs.writeFileSync(path.join(dir, file), content);
      write("package.json", JSON.stringify({ name: "p", main: "index.ts", dependencies: { vue: "3" } }));
      write("index.ts", 'import { used } from "./lib";\nconsole.log(used);\n');
      write("lib.ts", "export const used = 1;\nexport const inFile = 2;\nconsole.log(inFile);\n");
      expect((await runKnip(dir)).map((finding) => finding.rule)).toEqual(["exports"]);
      write("knip.json", JSON.stringify({ ignoreExportsUsedInFile: true }));
      expect(await runKnip(dir)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("gives exports, types and duplicate exports their position, and unused files none", async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vdoc-knip-lines-")));
    try {
      fs.mkdirSync(path.join(dir, "src"));
      const write = (file: string, content: string) => fs.writeFileSync(path.join(dir, file), content);
      write("package.json", JSON.stringify({ name: "p", main: "src/index.ts", dependencies: { vue: "3" } }));
      write("tsconfig.json", "{}");
      write("src/index.ts", 'import { used } from "./lib";\nimport both from "./dup";\nconsole.log(used, both);\n');
      write("src/lib.ts", "export const used = 1;\n\nexport const unusedExport = 2;\nexport type UnusedType = string;\n");
      write("src/dup.ts", "export const both = 1;\nexport default both;\n");
      write("src/orphan.ts", "export {};\n");
      const found = (await runKnip(dir)).map(({ rule, filePath, line, column }) => ({ rule, filePath, line, column }));

      expect(found).toContainEqual({ rule: "exports", filePath: "src/lib.ts", line: 3, column: 14 });
      expect(found).toContainEqual({ rule: "types", filePath: "src/lib.ts", line: 4, column: 13 });
      expect(found.find((finding) => finding.rule === "duplicates")?.line).toBeGreaterThan(0);
      expect(found).toContainEqual({ rule: "files", filePath: "src/orphan.ts", line: 0, column: 0 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
