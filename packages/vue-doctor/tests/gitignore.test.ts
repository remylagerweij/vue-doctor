import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitignoreMatcher, createProjectGitignoreMatcher } from "../src/utils/gitignore.js";
import { listProjectSourceFiles } from "../src/utils/list-source-files.js";

const tempDirs: string[] = [];

const makeTree = (files: Record<string, string>): string => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vdoc-gitignore-")));
  tempDirs.push(root);
  for (const [relativePath, content] of Object.entries(files)) {
    const target = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return root;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("createGitignoreMatcher", () => {
  it("ignores blank lines and # comments, while allowing escaped \\# and \\!", () => {
    const matcher = createGitignoreMatcher();
    matcher.addRules("# comment\n\n   \n\\#literal.ts\n\\!bang.ts\n");

    expect(matcher.ignores("# comment")).toBe(false);
    expect(matcher.ignores("#literal.ts")).toBe(true);
    expect(matcher.ignores("!bang.ts")).toBe(true);
    expect(matcher.ignores("src/App.vue")).toBe(false);
  });

  it("handles trailing / directory-only patterns", () => {
    const matcher = createGitignoreMatcher();
    matcher.addRules("generated/\nbuild-file\n");

    expect(matcher.ignores("generated", true)).toBe(true);
    expect(matcher.ignores("generated/Comp.vue", false)).toBe(true);
    expect(matcher.ignores("src/generated/Comp.vue", false)).toBe(true);
    // File named `generated` is not ignored by `generated/`
    expect(matcher.ignores("generated", false)).toBe(false);
    // Pattern without trailing slash matches both files and directories
    expect(matcher.ignores("build-file", false)).toBe(true);
    expect(matcher.ignores("build-file/a.ts", false)).toBe(true);
  });

  it("handles leading / and middle / anchored patterns vs unanchored patterns", () => {
    const matcher = createGitignoreMatcher();
    matcher.addRules("/root-only.vue\nsub/anchored.vue\nunanchored.vue\n");

    expect(matcher.ignores("root-only.vue")).toBe(true);
    expect(matcher.ignores("nested/root-only.vue")).toBe(false);

    expect(matcher.ignores("sub/anchored.vue")).toBe(true);
    expect(matcher.ignores("other/sub/anchored.vue")).toBe(false);

    expect(matcher.ignores("unanchored.vue")).toBe(true);
    expect(matcher.ignores("deep/nested/unanchored.vue")).toBe(true);
  });

  it("supports *, **, ?, and [...] globs", () => {
    const matcher = createGitignoreMatcher();
    matcher.addRules("*.log\nfile?.ts\n**/foo/**/bar.vue\ndocs/**\nslot[0-9].vue\n");

    expect(matcher.ignores("debug.log")).toBe(true);
    expect(matcher.ignores("logs/app.log")).toBe(true);

    expect(matcher.ignores("file1.ts")).toBe(true);
    expect(matcher.ignores("src/fileA.ts")).toBe(true);
    expect(matcher.ignores("file12.ts")).toBe(false);

    expect(matcher.ignores("foo/bar.vue")).toBe(true);
    expect(matcher.ignores("a/foo/bar.vue")).toBe(true);
    expect(matcher.ignores("a/foo/b/c/bar.vue")).toBe(true);
    expect(matcher.ignores("a/xfoo/bar.vue")).toBe(false);

    expect(matcher.ignores("docs", true)).toBe(false);
    expect(matcher.ignores("docs/guide.md")).toBe(true);
    expect(matcher.ignores("docs/nested/page.md")).toBe(true);

    expect(matcher.ignores("slot5.vue")).toBe(true);
    expect(matcher.ignores("slotA.vue")).toBe(false);
  });

  it("supports !negation overrides and enforces excluded parent directories", () => {
    const matcher = createGitignoreMatcher();
    matcher.addRules("*.log\n!important.log\n\ngenerated/*\n!generated/Keep.vue\n\nblocked/\n!blocked/Never.vue\n");

    expect(matcher.ignores("error.log")).toBe(true);
    expect(matcher.ignores("important.log")).toBe(false);
    expect(matcher.ignores("nested/important.log")).toBe(false);

    expect(matcher.ignores("generated/Drop.vue")).toBe(true);
    expect(matcher.ignores("generated/Keep.vue")).toBe(false);

    // A file inside an excluded directory cannot be re-included without re-including the directory.
    expect(matcher.ignores("blocked/Never.vue")).toBe(true);
  });

  it("supports nested .gitignore precedence over root rules", () => {
    const matcher = createGitignoreMatcher();
    matcher.addRules("*.generated.ts\n", "");
    matcher.addRules("!keep.generated.ts\nlocal-only.vue\n", "packages/app");

    expect(matcher.ignores("root.generated.ts")).toBe(true);
    expect(matcher.ignores("packages/app/drop.generated.ts")).toBe(true);
    expect(matcher.ignores("packages/app/keep.generated.ts")).toBe(false);
    expect(matcher.ignores("packages/app/local-only.vue")).toBe(true);
    expect(matcher.ignores("local-only.vue")).toBe(false);
  });

  it("handles trailing spaces unless escaped", () => {
    const matcher = createGitignoreMatcher();
    matcher.addRules("trimmed.ts   \nspaced\\ \n");

    expect(matcher.ignores("trimmed.ts")).toBe(true);
    expect(matcher.ignores("trimmed.ts   ")).toBe(false);
    expect(matcher.ignores("spaced ")).toBe(true);
    expect(matcher.ignores("spaced")).toBe(false);
  });
});

describe("createProjectGitignoreMatcher & listProjectSourceFiles integration", () => {
  it("loads root and nested .gitignore files from disk", () => {
    const root = makeTree({
      ".gitignore": "# root\n/root-ignored.vue\ngenerated/\n*.snap.ts\n",
      "src/.gitignore": "!keep.snap.ts\nlocal/\n",
      "root-ignored.vue": "<template />\n",
      "src/root-ignored.vue": "<template />\n",
      "src/App.vue": "<template />\n",
      "src/a.snap.ts": "export {};\n",
      "src/keep.snap.ts": "export {};\n",
      "src/local/Temp.vue": "<template />\n",
      "generated/Gen.vue": "<template />\n",
    });

    const matcher = createProjectGitignoreMatcher(root);
    expect(matcher.ignores("root-ignored.vue")).toBe(true);
    expect(matcher.ignores("src/root-ignored.vue")).toBe(false);
    expect(matcher.ignores("generated/Gen.vue")).toBe(true);
    expect(matcher.ignores("src/a.snap.ts")).toBe(true);
    expect(matcher.ignores("src/keep.snap.ts")).toBe(false);
    expect(matcher.ignores("src/local/Temp.vue")).toBe(true);

    expect(listProjectSourceFiles(root)).toEqual([
      "src/App.vue",
      "src/keep.snap.ts",
      "src/root-ignored.vue",
    ]);
  });
});
