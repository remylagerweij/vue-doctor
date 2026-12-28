import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  discoverProject,
  formatFrameworkName,
  hasVueDependency,
  inferVueVersion,
} from "../src/utils/discover-project.js";

const FIXTURES_DIRECTORY = path.resolve(import.meta.dirname, "fixtures");
const VALID_FRAMEWORKS = ["nuxt", "vite", "quasar", "vuecli", "unknown"];

describe("discoverProject", () => {
  it("detects Vue version from package.json", () => {
    const projectInfo = discoverProject(path.join(FIXTURES_DIRECTORY, "basic-vue"));
    expect(projectInfo.vueVersion).toBe("^3.5.0");
  });

  it("returns a valid framework", () => {
    const projectInfo = discoverProject(path.join(FIXTURES_DIRECTORY, "basic-vue"));
    expect(VALID_FRAMEWORKS).toContain(projectInfo.framework);
  });

  it("detects Vite framework from devDependencies", () => {
    const projectInfo = discoverProject(path.join(FIXTURES_DIRECTORY, "basic-vue"));
    expect(projectInfo.framework).toBe("vite");
  });

  it("detects TypeScript when tsconfig.json exists", () => {
    const projectInfo = discoverProject(path.join(FIXTURES_DIRECTORY, "basic-vue"));
    expect(projectInfo.hasTypeScript).toBe(true);
  });

  it("detects Nuxt framework", () => {
    const projectInfo = discoverProject(path.join(FIXTURES_DIRECTORY, "nuxt-app"));
    expect(projectInfo.framework).toBe("nuxt");
  });

  it("detects Vue version from nuxt project", () => {
    const projectInfo = discoverProject(path.join(FIXTURES_DIRECTORY, "nuxt-app"));
    expect(projectInfo.vueVersion).toBe("^3.5.0");
  });

  it("throws when package.json is missing", () => {
    expect(() => discoverProject("/nonexistent/path")).toThrow("No package.json found");
  });

  it("returns project name from package.json", () => {
    const projectInfo = discoverProject(path.join(FIXTURES_DIRECTORY, "basic-vue"));
    expect(projectInfo.projectName).toBe("basic-vue-fixture");
  });

  it("returns sourceFileCount as a number", () => {
    const projectInfo = discoverProject(path.join(FIXTURES_DIRECTORY, "basic-vue"));
    expect(typeof projectInfo.sourceFileCount).toBe("number");
  });
});

describe("formatFrameworkName", () => {
  it("formats known frameworks", () => {
    expect(formatFrameworkName("nuxt")).toBe("Nuxt");
    expect(formatFrameworkName("vite")).toBe("Vite");
    expect(formatFrameworkName("quasar")).toBe("Quasar");
    expect(formatFrameworkName("vuecli")).toBe("Vue CLI");
  });

  it("formats unknown framework as Vue", () => {
    expect(formatFrameworkName("unknown")).toBe("Vue");
  });
});

describe("inferVueVersion", () => {
  it.each([
    [{ quasar: "^1.22.10" }, "^2.6.0"],
    [{ quasar: "^2.14.0" }, "^3.0.0"],
    [{ "@quasar/app": "^2.4.3" }, "^2.6.0"],
    [{ "@quasar/app-vite": "^1.9.0" }, "^3.0.0"],
    [{ vitepress: "^1.0.0" }, "^3.0.0"],
    [{ "@slidev/cli": "latest" }, "^3.0.0"],
    [{ nuxt: "^2.15.0" }, "^2.7.0"],
    [{ "vue-template-compiler": "^2.6.14" }, "^2.6.14"],
  ])("derives the Vue version of %j", (dependencies, expected) => {
    expect(inferVueVersion(dependencies as Record<string, string>)).toBe(expected);
    expect(hasVueDependency({ dependencies: dependencies as Record<string, string> })).toBe(true);
  });

  it("does not take the SFC compiler of formatters and bundlers for a Vue project", () => {
    expect(inferVueVersion({ "@vue/compiler-sfc": "^3.4.0", svelte: "^5.0.0" })).toBeNull();
  });
});
