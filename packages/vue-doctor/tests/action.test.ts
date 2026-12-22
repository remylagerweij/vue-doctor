import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const actionSource = fs.readFileSync(path.join(REPO_ROOT, "action.yml"), "utf8");
/** The shell script of the step that starts the CLI. */
const script = actionSource
  .split(/^    - /m)
  .map((step) => /^      run: \|\n((?:        .*\n|\n)+)/m.exec(`${step}\n`)?.[1] ?? "")
  .find((run) => run.includes("npx"))!;
const inputVariables = [...script.matchAll(/\bINPUT_[A-Z_]+/g)].map(([name]) => name);

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

/** Runs the action's script against a checkout without `dist`, with `npx` replaced by one that prints its arguments. */
const runAction = (inputs: Record<string, string> = {}): string => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "vdoc-action-"));
  directories.push(directory);
  const packageDirectory = path.join(directory, "checkout", "packages", "vue-doctor");
  fs.mkdirSync(packageDirectory, { recursive: true });
  fs.writeFileSync(path.join(packageDirectory, "package.json"), JSON.stringify({ version: "9.8.7" }));
  // The repository root has a manifest too, without a version.
  fs.writeFileSync(path.join(directory, "checkout", "package.json"), JSON.stringify({ private: true }));
  const bin = path.join(directory, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "npx"), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  const run = spawnSync("bash", ["-c", script], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...Object.fromEntries(inputVariables.map((name) => [name, ""])),
      ...inputs,
      GITHUB_ACTION_PATH: path.join(directory, "checkout"),
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    },
  });
  expect(run.status, run.stderr).toBe(0);
  return run.stdout;
};

describe.skipIf(process.platform === "win32")("GitHub Action", () => {
  it("runs the CLI version of its own checkout, so pinning the action pins the CLI", () => {
    expect(runAction()).toContain("@remylagerweij/vue-doctor@9.8.7\n");
  });

  it("lets the version input override it", () => {
    expect(runAction({ INPUT_VERSION: "2.1.0" })).toContain("@remylagerweij/vue-doctor@2.1.0\n");
  });

  it("passes the project input on, and only when it is set", () => {
    expect(runAction({ INPUT_PROJECT: "web,api" })).toContain("--project\nweb,api\n");
    expect(runAction()).not.toContain("--project");
  });
});
