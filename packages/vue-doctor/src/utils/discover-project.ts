import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { GIT_LS_FILES_MAX_BUFFER_BYTES, SOURCE_FILE_PATTERN } from "../constants.js";
import type {
  DependencyInfo,
  Framework,
  PackageJson,
  ProjectInfo,
  WorkspacePackage,
} from "../types.js";
import { findMonorepoRoot, isMonorepoRoot } from "./find-monorepo-root.js";
import { readPackageJson } from "./read-package-json.js";
import { resolvePnpmCatalogVersion } from "./pnpm-catalog.js";

export const NUXT_CONFIG_FILENAMES = [
  "nuxt.config.ts",
  "nuxt.config.js",
  "nuxt.config.mjs",
  "nuxt.config.cjs",
];

const VITE_CONFIG_FILENAMES = [
  "vite.config.js",
  "vite.config.ts",
  "vite.config.mjs",
  "vite.config.cjs",
];

const QUASAR_CONFIG_FILENAMES = [
  "quasar.config.js",
  "quasar.config.ts",
  "quasar.conf.js",
];

const VUE_CLI_CONFIG_FILENAMES = [
  "vue.config.js",
  "vue.config.ts",
  "vue.config.cjs",
];

const FRAMEWORK_PACKAGES: Record<string, Framework> = {
  nuxt: "nuxt",
  vite: "vite",
  quasar: "quasar",
  "@quasar/app-vite": "quasar",
  "@quasar/app-webpack": "quasar",
  "@quasar/app": "quasar",
  "@vue/cli-service": "vuecli",
};

const FRAMEWORK_DISPLAY_NAMES: Record<Framework, string> = {
  nuxt: "Nuxt",
  vite: "Vite",
  quasar: "Quasar",
  vuecli: "Vue CLI",
  nitro: "Nitro",
  unknown: "Vue",
};

export const formatFrameworkName = (framework: Framework): string =>
  FRAMEWORK_DISPLAY_NAMES[framework];

const countSourceFiles = (rootDirectory: string, excludedDirectories: string[] = []): number => {
  const result = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: rootDirectory,
    encoding: "utf-8",
    maxBuffer: GIT_LS_FILES_MAX_BUFFER_BYTES,
  });

  if (result.error || result.status !== 0) {
    return 0;
  }

  const excludedPrefixes = excludedDirectories.map(
    (directory) => `${path.relative(rootDirectory, directory).split(path.sep).join("/")}/`,
  );
  return result.stdout
    .split("\n")
    .filter(
      (filePath) =>
        filePath.length > 0 &&
        SOURCE_FILE_PATTERN.test(filePath) &&
        !excludedPrefixes.some((prefix) => filePath.startsWith(prefix)),
    ).length;
};

const collectAllDependencies = (packageJson: PackageJson): Record<string, string> => ({
  ...packageJson.peerDependencies,
  ...packageJson.dependencies,
  ...packageJson.devDependencies,
});

const detectFrameworkFromDependencies = (dependencies: Record<string, string>): Framework => {
  for (const [packageName, frameworkName] of Object.entries(FRAMEWORK_PACKAGES)) {
    if (dependencies[packageName]) {
      return frameworkName;
    }
  }
  return "unknown";
};

/** UI frameworks other than Vue whose apps can also be served by Nitro (TanStack Start, SolidStart...). */
const OTHER_UI_FRAMEWORKS = ["react", "preact", "svelte", "solid-js", "@angular/core"];

/** A server built on Nitro alone (h3 handlers, no Vue app): the server rules apply, the Vue ones have nothing to check. */
const isStandaloneNitro = (packageJson: PackageJson): boolean => {
  const dependencies = collectAllDependencies(packageJson);
  return (
    Boolean(dependencies.nitropack || dependencies.nitro) &&
    !hasVueDependency(packageJson) &&
    !OTHER_UI_FRAMEWORKS.some((name) => dependencies[name])
  );
};

const detectFrameworkFromConfig = (directory: string): Framework => {
  for (const filename of NUXT_CONFIG_FILENAMES) {
    if (fs.existsSync(path.join(directory, filename))) return "nuxt";
  }
  for (const filename of QUASAR_CONFIG_FILENAMES) {
    if (fs.existsSync(path.join(directory, filename))) return "quasar";
  }
  for (const filename of VUE_CLI_CONFIG_FILENAMES) {
    if (fs.existsSync(path.join(directory, filename))) return "vuecli";
  }
  for (const filename of VITE_CONFIG_FILENAMES) {
    if (fs.existsSync(path.join(directory, filename))) return "vite";
  }
  return "unknown";
};

export const inferVueVersionFromNuxt = (nuxtVersion?: string | null): string => {
  if (!nuxtVersion) return "^3.0.0";
  const cleaned = nuxtVersion.replace(/^[\^~>=<]/, "").trim();
  if (cleaned.startsWith("2")) return "^2.7.0";
  if (cleaned.startsWith("4")) return "^3.5.0";
  return "^3.0.0";
};

/**
 * Packages released in lockstep with Vue: their version is the Vue version. `@vue/compiler-sfc` is left
 * out because formatters and bundler setups of other frameworks install it.
 */
const VUE_VERSIONED_PACKAGES = ["@vue/compat", "@vue/runtime-dom", "@vue/runtime-core", "vue-template-compiler", "vue-server-renderer"];

/** The major version a range starts at, e.g. `^2.15.0` -> 2; `null` for `latest` and other tags. */
const majorOf = (range: string): number | null => {
  const match = /(\d+)/.exec(range);
  return match ? Number(match[1]) : null;
};

/**
 * Vue version of a project that does not list `vue` itself, from packages that bring it along:
 * Nuxt, Quasar, VitePress, Slidev and the packages versioned with Vue. `null` when there are none.
 */
export const inferVueVersion = (dependencies: Record<string, string>): string | null => {
  for (const name of VUE_VERSIONED_PACKAGES) {
    if (dependencies[name]) return dependencies[name];
  }
  if (dependencies.nuxt) return inferVueVersionFromNuxt(dependencies.nuxt);
  // Quasar 1 and `@quasar/app` 1-2 are the Vue 2 line; everything after is Vue 3.
  if (dependencies.quasar) return majorOf(dependencies.quasar) === 1 ? "^2.6.0" : "^3.0.0";
  if (dependencies["@quasar/app"]) return (majorOf(dependencies["@quasar/app"]) ?? 3) < 3 ? "^2.6.0" : "^3.0.0";
  const vue3Only = ["@quasar/app-vite", "@quasar/app-webpack", "vitepress", "@slidev/cli"];
  return vue3Only.some((name) => dependencies[name]) ? "^3.0.0" : null;
};

const extractDependencyInfo = (packageJson: PackageJson, directory?: string): DependencyInfo => {
  const allDependencies = collectAllDependencies(packageJson);
  let vueVersion = allDependencies.vue ?? null;
  const framework = detectFrameworkFromDependencies(allDependencies);

  if (directory && vueVersion?.startsWith("catalog:")) {
    vueVersion = resolvePnpmCatalogVersion(directory, vueVersion, "vue") ?? vueVersion;
  }

  if (!vueVersion && framework === "nuxt") {
    vueVersion = inferVueVersionFromNuxt(allDependencies.nuxt);
  }

  return {
    vueVersion,
    framework,
  };
};

const parsePnpmWorkspacePatterns = (rootDirectory: string): string[] => {
  const workspacePath = path.join(rootDirectory, "pnpm-workspace.yaml");
  if (!fs.existsSync(workspacePath)) return [];

  const content = fs.readFileSync(workspacePath, "utf-8");
  const patterns: string[] = [];
  let isInsidePackagesBlock = false;

  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "packages:") {
      isInsidePackagesBlock = true;
      continue;
    }
    if (isInsidePackagesBlock && trimmed.startsWith("-")) {
      patterns.push(trimmed.replace(/^-\s*/, "").replace(/["']/g, ""));
    } else if (isInsidePackagesBlock && trimmed.length > 0 && !trimmed.startsWith("#")) {
      isInsidePackagesBlock = false;
    }
  }

  return patterns;
};

const getWorkspacePatterns = (rootDirectory: string, packageJson: PackageJson): string[] => {
  const pnpmPatterns = parsePnpmWorkspacePatterns(rootDirectory);
  if (pnpmPatterns.length > 0) return pnpmPatterns;

  if (Array.isArray(packageJson.workspaces)) {
    return packageJson.workspaces;
  }

  if (packageJson.workspaces?.packages) {
    return packageJson.workspaces.packages;
  }

  return [];
};

const resolveWorkspaceDirectories = (rootDirectory: string, pattern: string): string[] => {
  const cleanPattern = pattern.replace(/["']/g, "").replace(/\/\*\*$/, "/*");

  if (!cleanPattern.includes("*")) {
    const directoryPath = path.join(rootDirectory, cleanPattern);
    if (fs.existsSync(directoryPath) && fs.existsSync(path.join(directoryPath, "package.json"))) {
      return [directoryPath];
    }
    return [];
  }

  const wildcardIndex = cleanPattern.indexOf("*");
  const baseDirectory = path.join(rootDirectory, cleanPattern.slice(0, wildcardIndex));
  const suffixAfterWildcard = cleanPattern.slice(wildcardIndex + 1);

  if (!fs.existsSync(baseDirectory) || !fs.statSync(baseDirectory).isDirectory()) {
    return [];
  }

  return fs
    .readdirSync(baseDirectory)
    .map((entry) => path.join(baseDirectory, entry, suffixAfterWildcard))
    .filter(
      (entryPath) =>
        fs.existsSync(entryPath) &&
        fs.statSync(entryPath).isDirectory() &&
        fs.existsSync(path.join(entryPath, "package.json")),
    );
};

/** Linters, type checkers and test helpers whose name mentions Vue; depending on one does not make a package a Vue project. */
const VUE_TOOLING_PACKAGE =
  /(?:^|\/)(?:vue-doctor|vue-tsc|vue-eslint-parser|vue-component-meta)$|^@vue\/(?:test-utils|tsconfig|eslint-config-|language-)|eslint-plugin-vue|eslint-config-vue|prettier-plugin-vue/;

export const hasVueDependency = (packageJson: PackageJson): boolean => {
  const allDependencies = collectAllDependencies(packageJson);
  return (
    Object.keys(allDependencies).some(
      (packageName) => packageName === "nuxt" || (packageName.includes("vue") && !VUE_TOOLING_PACKAGE.test(packageName)),
    ) || inferVueVersion(allDependencies) !== null
  );
};

/** Whether a package is scanned as a project of its own: a Vue/Nuxt package or a standalone Nitro server. */
const isProjectPackage = (packageJson: PackageJson): boolean =>
  hasVueDependency(packageJson) || isStandaloneNitro(packageJson);

const findVueInWorkspaces = (rootDirectory: string, packageJson: PackageJson): DependencyInfo => {
  const patterns = getWorkspacePatterns(rootDirectory, packageJson);
  const result: DependencyInfo = { vueVersion: null, framework: "unknown" };

  for (const pattern of patterns) {
    const directories = resolveWorkspaceDirectories(rootDirectory, pattern);

    for (const workspaceDirectory of directories) {
      const workspacePackageJson = readPackageJson(path.join(workspaceDirectory, "package.json"));
      const info = extractDependencyInfo(workspacePackageJson);

      if (info.vueVersion && !result.vueVersion) {
        result.vueVersion = info.vueVersion;
      }
      if (info.framework !== "unknown" && result.framework === "unknown") {
        result.framework = info.framework;
      }

      if (result.vueVersion && result.framework !== "unknown") {
        return result;
      }
    }
  }

  return result;
};

/**
 * What the enclosing monorepo adds to a workspace that does not declare it: the Vue version and
 * framework of the root's own package.json. Siblings say nothing about a workspace's framework; only
 * the Vue version is taken from them, for a workspace that uses Vue packages without declaring `vue`.
 */
const findDependencyInfoFromMonorepoRoot = (directory: string, packageJson: PackageJson): DependencyInfo => {
  const monorepoRoot = findMonorepoRoot(directory);
  if (!monorepoRoot) return { vueVersion: null, framework: "unknown" };

  const rootPackageJson = readPackageJson(path.join(monorepoRoot, "package.json"));
  const rootInfo = extractDependencyInfo(rootPackageJson, monorepoRoot);
  const siblingVersion = (): string | null =>
    hasVueDependency(packageJson) ? findVueInWorkspaces(monorepoRoot, rootPackageJson).vueVersion : null;

  return { vueVersion: rootInfo.vueVersion ?? siblingVersion(), framework: rootInfo.framework };
};

export const discoverVueSubprojects = (rootDirectory: string): WorkspacePackage[] => {
  if (!fs.existsSync(rootDirectory) || !fs.statSync(rootDirectory).isDirectory()) return [];

  const entries = fs.readdirSync(rootDirectory, { withFileTypes: true });
  const packages: WorkspacePackage[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") {
      continue;
    }

    const subdirectory = path.join(rootDirectory, entry.name);
    const packageJsonPath = path.join(subdirectory, "package.json");
    if (!fs.existsSync(packageJsonPath)) continue;

    const packageJson = readPackageJson(packageJsonPath);
    if (!isProjectPackage(packageJson)) continue;

    const name = packageJson.name ?? entry.name;
    packages.push({ name, directory: subdirectory });
  }

  return packages;
};

/**
 * Every workspace directory (a directory with a package.json matching the workspace patterns) of a
 * monorepo root, Vue or not, in pattern order. Empty when `rootDirectory` declares no workspaces.
 */
export const listWorkspaceDirectories = (rootDirectory: string): string[] => {
  const packageJsonPath = path.join(rootDirectory, "package.json");
  if (!fs.existsSync(packageJsonPath)) return [];

  const packageJson = readPackageJson(packageJsonPath);
  const directories = new Set<string>();
  for (const pattern of getWorkspacePatterns(rootDirectory, packageJson)) {
    for (const workspaceDirectory of resolveWorkspaceDirectories(rootDirectory, pattern)) {
      directories.add(path.resolve(workspaceDirectory));
    }
  }
  return [...directories];
};

export const listWorkspacePackages = (rootDirectory: string): WorkspacePackage[] => {
  const packages: WorkspacePackage[] = [];

  for (const workspaceDirectory of listWorkspaceDirectories(rootDirectory)) {
    const workspacePackageJson = readPackageJson(path.join(workspaceDirectory, "package.json"));
    if (!isProjectPackage(workspacePackageJson)) continue;

    const name = workspacePackageJson.name ?? path.basename(workspaceDirectory);
    packages.push({ name, directory: workspaceDirectory });
  }

  return packages;
};

/** Names of the workspaces that are not scanned: they use neither Vue, Nuxt nor standalone Nitro. */
export const listSkippedWorkspaceNames = (rootDirectory: string): string[] => {
  const scanned = new Set(listWorkspacePackages(rootDirectory).map((workspace) => workspace.directory));
  return listWorkspaceDirectories(rootDirectory)
    .filter((directory) => !scanned.has(directory))
    .map((directory) => readPackageJson(path.join(directory, "package.json")).name ?? path.basename(directory));
};

/**
 * The monorepo root itself as a project, when its own package.json depends on Vue, Nuxt or Nitro (the
 * same detection as for workspaces), e.g. a Nuxt app at the root with only `docs` as a workspace.
 */
export const getRootPackage = (rootDirectory: string): WorkspacePackage | null => {
  const packageJsonPath = path.join(rootDirectory, "package.json");
  if (!fs.existsSync(packageJsonPath)) return null;

  const packageJson = readPackageJson(packageJsonPath);
  if (!isProjectPackage(packageJson)) return null;
  return { name: packageJson.name ?? path.basename(rootDirectory), directory: rootDirectory };
};

/**
 * Directories of the workspace projects (Vue, Nuxt and Nitro workspaces) nested in a monorepo root; empty for any
 * other directory. They are scanned as projects of their own, so the root project's analysis must
 * leave their files alone. Other workspaces are not projects: their files stay with the root.
 */
export const listNestedWorkspaceDirectories = (directory: string): string[] =>
  isMonorepoRoot(directory)
    ? listWorkspacePackages(directory)
        .map((workspace) => workspace.directory)
        .filter((workspace) => workspace !== path.resolve(directory))
    : [];

const isSolutionTsconfig = (tsconfigPath: string): boolean => {
  try {
    const content = fs.readFileSync(tsconfigPath, "utf-8");
    return /"references"\s*:\s*\[/.test(content) && !/"compilerOptions"\s*:\s*\{/.test(content);
  } catch {
    return false;
  }
};

/**
 * Relative path of the project's primary TypeScript config (`tsconfig.app.json` when `tsconfig.json`
 * is a solution-style references file, else `tsconfig.json`), or `null` when the project has none.
 */
export const resolveTsconfigPath = (directory: string): string | null => {
  const hasRootTsconfig = fs.existsSync(path.join(directory, "tsconfig.json"));
  const hasAppTsconfig = fs.existsSync(path.join(directory, "tsconfig.app.json"));
  if (hasAppTsconfig && (!hasRootTsconfig || isSolutionTsconfig(path.join(directory, "tsconfig.json")))) {
    return "tsconfig.app.json";
  }
  if (hasRootTsconfig) return "tsconfig.json";
  return null;
};

const createProjectInfo = (
  directory: string,
  packageJson: PackageJson,
  { vueVersion, framework }: DependencyInfo,
): ProjectInfo => {
  const projectName = packageJson.name ?? path.basename(directory);
  const hasTypeScript = resolveTsconfigPath(directory) !== null;
  const sourceFileCount = countSourceFiles(directory, listNestedWorkspaceDirectories(directory));

  return {
    rootDirectory: directory,
    projectName,
    vueVersion,
    framework,
    hasTypeScript,
    sourceFileCount,
  };
};

/** Vue Doctor has rules for this project: it uses Vue (or Nuxt), or is a standalone Nitro server. */
export const isSupportedProject = (project: Pick<ProjectInfo, "vueVersion" | "framework">): boolean =>
  project.vueVersion !== null || project.framework === "nitro";

export const discoverProject = (directory: string): ProjectInfo => {
  const packageJsonPath = path.join(directory, "package.json");
  if (!fs.existsSync(packageJsonPath)) {
    throw new Error(`No package.json found in ${directory}`);
  }

  const packageJson = readPackageJson(packageJsonPath);
  if (isStandaloneNitro(packageJson)) {
    return createProjectInfo(directory, packageJson, { vueVersion: null, framework: "nitro" });
  }
  let { vueVersion, framework } = extractDependencyInfo(packageJson, directory);

  // Also try to detect framework from config files
  if (framework === "unknown") {
    framework = detectFrameworkFromConfig(directory);
  }

  // If framework is nuxt but no vue version found, infer from nuxt
  if (!vueVersion && framework === "nuxt") {
    vueVersion = inferVueVersionFromNuxt(collectAllDependencies(packageJson).nuxt);
  }

  if (vueVersion?.startsWith("catalog:")) {
    vueVersion = resolvePnpmCatalogVersion(directory, vueVersion, "vue") ?? vueVersion;
  }

  const hasOwnVue = Boolean(vueVersion);

  if (!vueVersion || (framework === "unknown" && !hasOwnVue)) {
    const workspaceInfo = findVueInWorkspaces(directory, packageJson);
    if (!vueVersion && workspaceInfo.vueVersion) {
      vueVersion = workspaceInfo.vueVersion;
    }
    if (framework === "unknown" && workspaceInfo.framework !== "unknown") {
      framework = workspaceInfo.framework;
    }
  }

  if ((!vueVersion || framework === "unknown") && !isMonorepoRoot(directory)) {
    const monorepoInfo = findDependencyInfoFromMonorepoRoot(directory, packageJson);
    vueVersion ??= monorepoInfo.vueVersion;
    if (framework === "unknown") framework = monorepoInfo.framework;
  }

  // Last resort, so a VitePress docs site at a monorepo root does not hide its packages' Vue version.
  vueVersion ??= inferVueVersion(collectAllDependencies(packageJson));

  return createProjectInfo(directory, packageJson, { vueVersion, framework });
};
