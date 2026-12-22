import path from "node:path";
import type { WorkspacePackage } from "../types.js";
import { discoverVueSubprojects, getRootPackage, listSkippedWorkspaceNames, listWorkspacePackages } from "./discover-project.js";
import { isMonorepoRoot } from "./find-monorepo-root.js";
import { logger } from "./logger.js";
import { promptMultiselect } from "./prompts.js";

/** `--project` names no project of the monorepo. The CLI maps it to exit code 2. */
export class UnknownProjectError extends Error {
  constructor(requested: string[], available: string[]) {
    super(`No project named ${requested.map((name) => `"${name}"`).join(", ")}. Available projects: ${available.join(", ")}.`);
    this.name = "UnknownProjectError";
  }
}

/** Says which workspaces of a monorepo root are left out of the scan, so a missing one is never silent. */
const reportSkippedWorkspaces = (rootDirectory: string): void => {
  const skipped = listSkippedWorkspaceNames(rootDirectory);
  if (skipped.length === 0) return;
  const noun = skipped.length === 1 ? "workspace" : "workspaces";
  logger.dim(`Skipped ${skipped.length} ${noun} without Vue, Nuxt or Nitro: ${skipped.join(", ")}`);
};

export const selectProjects = async (
  directory: string,
  projectFilter?: string,
  shouldSkipPrompts: boolean = false,
): Promise<string[]> => {
  if (!isMonorepoRoot(directory)) {
    return [directory];
  }

  const workspacePackages = listWorkspacePackages(directory);
  if (workspacePackages.length === 0) {
    const subprojects = discoverVueSubprojects(directory);
    if (subprojects.length === 0) return [directory];
    return subprojects.map((pkg) => pkg.directory);
  }

  // A root that is itself a Vue/Nuxt app is a project next to its workspaces (e.g. a Nuxt app with
  // only `docs` as a workspace); its own scan leaves the nested workspaces' files to them.
  const rootPackage = getRootPackage(directory);
  const packages = rootPackage ? [rootPackage, ...workspacePackages] : workspacePackages;

  if (projectFilter) {
    const requestedProjects = projectFilter.split(",").map((name) => name.trim()).filter(Boolean);
    const isNamed = (pkg: WorkspacePackage, name: string): boolean =>
      pkg.name === name || path.basename(pkg.directory) === name || pkg.directory === path.resolve(directory, name);
    const unknown = requestedProjects.filter((name) => !packages.some((pkg) => isNamed(pkg, name)));
    if (unknown.length > 0) throw new UnknownProjectError(unknown, packages.map((pkg) => pkg.name));
    return packages
      .filter((pkg) => requestedProjects.some((name) => isNamed(pkg, name)))
      .map((pkg) => pkg.directory);
  }

  reportSkippedWorkspaces(directory);

  if (shouldSkipPrompts) {
    return packages.map((pkg) => pkg.directory);
  }

  if (packages.length === 1) {
    return [packages[0].directory];
  }

  const selectedProjects = await promptMultiselect(
    "Select Vue projects to scan:",
    packages.map((pkg: WorkspacePackage) => ({ label: pkg.name, value: pkg.directory })),
  );

  if (selectedProjects.length === 0) {
    return [directory];
  }

  return selectedProjects;
};
