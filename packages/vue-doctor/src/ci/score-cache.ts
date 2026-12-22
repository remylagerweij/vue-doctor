import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Report } from '../report/model.js';
import { diagnose } from '../core/diagnose.js';
import { relativeToSourceRoot } from '../utils/find-source-root.js';
import { createKnipSession } from '../utils/run-knip.js';
import { buildReport, type ProjectResult } from '../report/build-report.js';
import { logger } from '../utils/logger.js';
import { createPrivateTempDirectory } from '../utils/private-temp.js';

const execFileAsync = promisify(execFile);

export interface ScoreDeltaInfo {
  baseScore: number | null;
  scoreDelta: number | null;
  newIssuesCount: number;
  fixedIssuesCount: number;
}

/**
 * The project whose score stands for the whole report in the commit status and the Action's `score`
 * output: the lowest-scoring one, so a drop in one project of a monorepo is not hidden by the others.
 */
export const getHeadlineProject = (report: Report): Report['projects'][number] | undefined =>
  report.projects.reduce<Report['projects'][number] | undefined>(
    (lowest, project) => (lowest && lowest.score.value <= project.score.value ? lowest : project),
    undefined,
  );

export const loadCachedBaseReport = (cachePath: string): Report | null => {
  try {
    if (fs.existsSync(cachePath)) {
      const content = fs.readFileSync(cachePath, 'utf8');
      return JSON.parse(content) as Report;
    }
  } catch (err: any) {
    logger.warn(`Could not read cached base report at ${cachePath}: ${err.message}`);
  }
  return null;
};

export const isShallowRepository = async (cwd: string): Promise<boolean> => {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--is-shallow-repository'], { cwd });
    return stdout.trim() === 'true';
  } catch {
    return false;
  }
};

export const scanBaseBranchWithWorktree = async (
  projectDir: string,
  baseRef: string,
  /** The scanned projects, relative to `projectDir`; those missing on the base branch are left out. */
  projects: string[] = ['.'],
): Promise<Report | null> => {
  const isShallow = await isShallowRepository(projectDir);
  if (isShallow) {
    logger.warn(
      'Git repository is a shallow clone (fetch-depth is not 0). Cannot create a worktree for base branch. ' +
        'Set `fetch-depth: 0` in actions/checkout to enable score delta calculation.',
    );
    return null;
  }

  const tempDir = createPrivateTempDirectory("base-worktree");
  const worktreePath = path.join(tempDir.directory, 'repo');

  try {
    logger.log(`Creating git worktree at ${worktreePath} for base ref ${baseRef}...`);
    await execFileAsync('git', ['worktree', 'add', '--detach', worktreePath, baseRef], { cwd: projectDir });

    logger.log('Scanning base branch in worktree...');
    const scanDirectory = path.join(worktreePath, relativeToSourceRoot(projectDir));
    const knipSession = projects.length > 1 ? createKnipSession() : undefined;
    const results: ProjectResult[] = [];
    for (const project of projects) {
      const directory = path.join(scanDirectory, project);
      if (!fs.existsSync(path.join(directory, 'package.json'))) continue;
      results.push({ directory, result: await diagnose(directory, { knipSession }) });
    }
    if (results.length === 0) return null;
    return buildReport(results, { version: '2.0.0', generatedAt: null, scanDirectory });
  } catch (err: any) {
    logger.warn(`Worktree scan for base ref ${baseRef} failed: ${err.message}`);
    return null;
  } finally {
    try {
      await execFileAsync('git', ['worktree', 'remove', '--force', worktreePath], { cwd: projectDir });
      tempDir.dispose();
    } catch {
      // Ignore cleanup error
    }
  }
};

export const calculateScoreDelta = (
  currentReport: Report,
  baseReport: Report | null,
): ScoreDeltaInfo => {
  if (!baseReport) {
    return {
      baseScore: null,
      scoreDelta: null,
      newIssuesCount: 0,
      fixedIssuesCount: 0,
    };
  }

  const headline = getHeadlineProject(currentReport);
  const baseHeadline = baseReport.projects.find((project) => project.root === headline?.root);
  const baseScore = headline ? (baseHeadline?.score.value ?? null) : null;
  // Scores of different formula versions are not comparable (a base report cached before an upgrade).
  const isComparable = currentReport.scoreVersion === baseReport.scoreVersion;
  const scoreDelta = isComparable && headline && baseScore !== null ? headline.score.value - baseScore : null;

  // Only projects of this run are compared: one left out of it did not have its findings fixed.
  const scannedRoots = new Set(currentReport.projects.map((project) => project.root));
  // The project root keeps equal files of two projects apart.
  const findingKeys = (report: Report): Set<string> =>
    new Set(
      report.projects
        .filter((project) => scannedRoots.has(project.root))
        .flatMap((project) => project.findings.map((f) => `${project.root}:${f.fingerprint || `${f.file}:${f.ruleId}`}`)),
    );
  const baseFingerprints = findingKeys(baseReport);
  const currentFingerprints = findingKeys(currentReport);

  let newCount = 0;
  for (const fp of currentFingerprints) {
    if (!baseFingerprints.has(fp)) newCount += 1;
  }

  let fixedCount = 0;
  for (const fp of baseFingerprints) {
    if (!currentFingerprints.has(fp)) fixedCount += 1;
  }

  return {
    baseScore: isComparable ? baseScore : null,
    scoreDelta,
    newIssuesCount: newCount,
    fixedIssuesCount: fixedCount,
  };
};
