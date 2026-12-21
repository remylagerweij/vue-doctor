// Corpus discovery: finds popular public Vue/Nuxt repositories, verifies each one really is a Vue project, and writes
// a manifest (`benchmarks/corpus.json`) with pinned commits that `benchmark.mjs --repos-file` and the aggregate check against.
//
//   node scripts/corpus/discover.mjs [--limit 1000] [--min-stars 50] [--pushed-within-days 365] [--max-per-owner 5]
//                                    [--min-vue-files 10] [--concurrency 8] [--output benchmarks/corpus.json]
//
// 1. Candidates: the union of several GitHub searches (primary language Vue, and the vue/nuxt/quasar/vitepress topics),
//    each split into star windows because the search API returns at most 1000 results per query.
// 2. Verification without cloning anything: HEAD is pinned with `git ls-remote`, the file list comes from one Git Trees API
//    call, and the few package.json files from raw.githubusercontent.com. The tree must contain enough `.vue` files and a
//    package.json that depends on vue, nuxt or quasar. Rejections are recorded with their reason.
// 3. Selection: best by stars first, at most `--max-per-owner` per owner so one organisation cannot dominate.
// Needs GITHUB_TOKEN for the search API.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** Licences whose code may be scanned and linked to; the corpus only publishes aggregates. */
export const ALLOWED_LICENSES = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "MPL-2.0", "Unlicense", "0BSD", "CC0-1.0"]);

/** Search queries whose union forms the candidate pool (the qualifiers every query shares are added later). */
export const SEARCH_QUERIES = [
  "language:Vue",
  "topic:vue",
  "topic:vuejs",
  "topic:vue3",
  "topic:nuxt",
  "topic:nuxt3",
  "topic:nuxtjs",
  "topic:quasar",
  "topic:vitepress",
];

/**
 * Dependencies that make a package.json a Vue project. Keep in step with what Vue Doctor derives a Vue version from
 * (`src/utils/discover-project.ts`): tooling alone (`@vitejs/plugin-vue`, `@vue/cli-service`, `vue-demi`) is not enough,
 * the scan would refuse the project.
 */
export const VUE_DEPENDENCIES = [
  /^vue$/,
  /^nuxt$/,
  /^quasar$/,
  /^@quasar\/app(-vite|-webpack)?$/,
  /^vitepress$/,
  /^@slidev\/cli$/,
  /^@vue\/(compat|runtime-dom|runtime-core)$/,
  /^vue-(template-compiler|server-renderer)$/,
];

/**
 * Paths whose `.vue` files do not count towards "is this a Vue project": dependencies, build output, tests and fixtures,
 * examples, demos, docs and vendored code. A repository must have its Vue source outside these.
 */
const IGNORED_PATH = /(^|\/)(node_modules|dist|build|\.nuxt|\.output|fixtures?|__fixtures__|__tests__|tests?|e2e|cypress|examples?|playgrounds?|demos?|samples?|docs?|stories|benchmarks?|vendor|third[-_]party)\//;

const log = (message) => process.stderr.write(`${message}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Turns search items into candidates; drops forks, archives, disabled repos, unknown licences and odd names. */
export const toCandidates = (items) =>
  items
    .filter((item) => !item.fork && !item.archived && !item.disabled && ALLOWED_LICENSES.has(item.license?.spdx_id))
    .filter((item) => /^[\w.-]+\/[\w.-]+$/.test(item.full_name) && !item.full_name.split("/").some((part) => part === "." || part === ".."))
    .map((item) => ({
      id: item.full_name.replace("/", "__"),
      fullName: item.full_name,
      url: `https://github.com/${item.full_name}.git`,
      license: item.license.spdx_id,
      stars: item.stargazers_count,
    }));

/** Counts `.vue` files in a `git ls-tree -r --name-only` listing, skipping ignored paths. */
export const countVueFiles = (paths) => paths.filter((file) => file.endsWith(".vue") && !IGNORED_PATH.test(file)).length;

/** The package.json files worth reading: the root first, then the shallowest ones outside ignored paths. */
export const pickPackageJsons = (paths, max = 12) =>
  paths
    .filter((file) => (file === "package.json" || file.endsWith("/package.json")) && !IGNORED_PATH.test(file))
    .sort((left, right) => left.split("/").length - right.split("/").length || left.localeCompare(right))
    .slice(0, max);

/** Returns the Vue-ish dependency names a package.json declares (dependencies, dev and peer). */
export const vueDependenciesOf = (manifest) => {
  const names = new Set();
  for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
    for (const name of Object.keys(manifest?.[field] ?? {})) if (VUE_DEPENDENCIES.some((pattern) => pattern.test(name))) names.add(name);
  }
  return [...names].sort();
};

/**
 * Picks the directory to scan. `dependencyDirectories` are the directories (repo-relative, "" for the root) whose
 * package.json declares Vue-ish dependencies. Vue Doctor needs a Vue dependency in the package.json of the scanned
 * directory, so the root is used when it declares one; otherwise the directory with the most `.vue` files below it
 * (the shallowest on a tie). Returns `{ directory, vueFiles }`, with `directory` "." for the root.
 */
export const chooseDirectory = (paths, dependencyDirectories) => {
  const vueFiles = paths.filter((file) => file.endsWith(".vue") && !IGNORED_PATH.test(file));
  if (dependencyDirectories.includes("") || dependencyDirectories.length === 0) return { directory: ".", vueFiles: vueFiles.length };
  const ranked = dependencyDirectories
    .map((directory) => ({ directory, count: vueFiles.filter((file) => file.startsWith(`${directory}/`)).length }))
    .sort((left, right) => right.count - left.count || left.directory.split("/").length - right.directory.split("/").length || left.directory.localeCompare(right.directory));
  return { directory: ranked[0].directory, vueFiles: ranked[0].count };
};

/** Decides from the tree facts whether a candidate is a Vue project; returns the reason when it is not. */
export const judge = ({ vueFiles, dependencies }, { minVueFiles }) => {
  if (dependencies.length === 0) return { ok: false, reason: "no Vue dependency (vue, nuxt, quasar, vitepress, slidev) in any package.json" };
  if (vueFiles < minVueFiles) return { ok: false, reason: `only ${vueFiles} .vue files (minimum ${minVueFiles})` };
  return { ok: true };
};

/** Best first by stars, with at most `maxPerOwner` repositories per owner. */
export const selectBest = (verified, { limit, maxPerOwner }) => {
  const perOwner = new Map();
  const selected = [];
  const seen = new Set();
  for (const repo of [...verified].sort((left, right) => right.stars - left.stars || left.id.localeCompare(right.id))) {
    const owner = repo.fullName.split("/")[0].toLowerCase();
    if ((perOwner.get(owner) ?? 0) >= maxPerOwner) continue;
    // Mirrors point at the same commit; only the most starred one counts.
    if (repo.sha && seen.has(repo.sha)) continue;
    seen.add(repo.sha);
    perOwner.set(owner, (perOwner.get(owner) ?? 0) + 1);
    selected.push(repo);
    if (selected.length >= limit) break;
  }
  return selected;
};

const api = async (url, token) => {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28", "user-agent": "vue-doctor-corpus" },
    });
    if (response.ok) return response.json();
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    if ((response.status === 403 || response.status === 429) && attempt < 6) {
      const waitMs = Math.min(Math.max(reset * 1000 - Date.now(), 10_000), 120_000);
      log(`rate limited; waiting ${Math.round(waitMs / 1000)}s`);
      await sleep(waitMs);
      continue;
    }
    throw new Error(`${url}: HTTP ${response.status}`);
  }
};

/** Resolves HEAD of the default branch with `git ls-remote` (a few bytes over the wire, no REST quota). */
const resolveHead = (url) =>
  new Promise((resolve) => {
    const child = spawn("git", ["ls-remote", url, "HEAD"], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("error", () => resolve(undefined));
    child.on("close", () => {
      clearTimeout(timer);
      const sha = stdout.split(/\s+/)[0];
      resolve(/^[0-9a-f]{40}$/.test(sha) ? sha : undefined);
    });
  });

/** All candidates for one search query, walking star windows downwards past the 1000-result cap. */
const searchAll = async (base, { token, minStars, pushedAfter, wanted }) => {
  const found = new Map();
  let upper; // inclusive upper star bound of the current window
  for (;;) {
    const stars = upper === undefined ? `>=${minStars}` : `${minStars}..${upper}`;
    const query = `${base} stars:${stars} pushed:>${pushedAfter} fork:false archived:false`;
    let lowest = Infinity;
    let received = 0;
    for (let page = 1; page <= 10; page++) {
      await sleep(2200); // the search API allows 30 requests a minute
      const body = await api(`https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=100&page=${page}`, token);
      received += body.items.length;
      for (const candidate of toCandidates(body.items)) found.set(candidate.id, candidate);
      for (const item of body.items) lowest = Math.min(lowest, item.stargazers_count);
      if (body.items.length < 100) break;
    }
    log(`  ${query}: ${received} results, ${found.size} kept`);
    // Stop when the window was not full, the floor is reached, enough candidates are known, or ties stop the descent.
    if (received < 1000 || !Number.isFinite(lowest) || lowest <= minStars || found.size >= wanted || lowest === upper) break;
    upper = lowest;
  }
  return found;
};

/** Reads a small text file of a pinned commit from raw.githubusercontent.com (not part of the REST quota). */
const readRaw = async (fullName, sha, file) => {
  const response = await fetch(`https://raw.githubusercontent.com/${fullName}/${sha}/${file.split("/").map(encodeURIComponent).join("/")}`, { headers: { "user-agent": "vue-doctor-corpus" } });
  return response.ok ? response.text() : undefined;
};

/** Verifies one candidate without cloning it; returns the facts and the pinned SHA, or `{ error }`. */
export const inspect = async (candidate, token) => {
  const sha = await resolveHead(candidate.url);
  if (!sha) return { error: "HEAD not resolvable" };
  let tree;
  try {
    tree = await api(`https://api.github.com/repos/${candidate.fullName}/git/trees/${sha}?recursive=1`, token);
  } catch (error) {
    return { error: `tree not readable (${error instanceof Error ? error.message.replace(/^.*: /, "") : "error"})` };
  }
  // A truncated tree (very large repo) still lists the first ~100k entries, which is enough to judge.
  const paths = (tree.tree ?? []).filter((entry) => entry.type === "blob").map((entry) => entry.path);
  const dependencies = new Set();
  const dependencyDirectories = [];
  for (const file of pickPackageJsons(paths, 30)) {
    const text = await readRaw(candidate.fullName, sha, file);
    let names = [];
    try {
      names = vueDependenciesOf(JSON.parse(text ?? ""));
    } catch {
      // an unreadable package.json is simply not evidence
    }
    if (names.length === 0) continue;
    for (const name of names) dependencies.add(name);
    dependencyDirectories.push(file === "package.json" ? "" : file.slice(0, -"/package.json".length));
    // The root declaring Vue is decisive: no need to read the rest of a large monorepo.
    if (file === "package.json") break;
  }
  const { directory, vueFiles } = chooseDirectory(paths, dependencyDirectories);
  return { sha, directory, vueFiles, dependencies: [...dependencies].sort() };
};

/** Runs `worker` over `items` with a fixed number of concurrent tasks, stopping early when `shouldStop()` is true. */
const pool = async (items, concurrency, worker, shouldStop) => {
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < items.length && !shouldStop()) await worker(items[next++]);
    }),
  );
};

export const main = async (argv = process.argv.slice(2)) => {
  const { values } = parseArgs({
    args: argv,
    options: {
      limit: { type: "string", default: "1000" },
      "min-stars": { type: "string", default: "50" },
      "pushed-within-days": { type: "string", default: "365" },
      "max-per-owner": { type: "string", default: "5" },
      "min-vue-files": { type: "string", default: "10" },
      concurrency: { type: "string", default: "8" },
      output: { type: "string", default: "benchmarks/corpus.json" },
    },
    strict: true,
    allowPositionals: false,
  });
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is required for the GitHub search API.");
  const numbers = Object.fromEntries(["limit", "min-stars", "pushed-within-days", "max-per-owner", "min-vue-files", "concurrency"].map((key) => [key, Number(values[key])]));
  if (!Object.values(numbers).every((value) => Number.isInteger(value) && value > 0)) throw new Error("All numeric options must be positive integers.");
  const limit = numbers.limit;
  const minStars = numbers["min-stars"];
  const pushedAfter = new Date(Date.now() - numbers["pushed-within-days"] * 86_400_000).toISOString().slice(0, 10);

  log("Searching candidates");
  const candidates = new Map();
  for (const base of SEARCH_QUERIES) {
    for (const [id, candidate] of await searchAll(base, { token, minStars, pushedAfter, wanted: limit * 3 })) candidates.set(id, candidate);
  }
  const ordered = [...candidates.values()].sort((left, right) => right.stars - left.stars || left.id.localeCompare(right.id));
  log(`${ordered.length} candidates; verifying in star order until ${limit} are accepted`);

  const accepted = [];
  const rejected = [];
  const perOwner = new Map();
  const commits = new Set();
  let done = 0;
  // Verification stops once enough repositories are accepted *after* the per-owner cap, so the cap is applied up front.
  const worker = async (candidate) => {
    const owner = candidate.fullName.split("/")[0].toLowerCase();
    if ((perOwner.get(owner) ?? 0) >= numbers["max-per-owner"]) return;
    const facts = await inspect(candidate, token);
    done += 1;
    if (done % 50 === 0) log(`  verified ${done}, accepted ${accepted.length}`);
    if (facts.error) return void rejected.push({ id: candidate.id, reason: facts.error });
    const verdict = judge(facts, { minVueFiles: numbers["min-vue-files"] });
    if (!verdict.ok) return void rejected.push({ id: candidate.id, stars: candidate.stars, reason: verdict.reason });
    if (commits.has(facts.sha)) return void rejected.push({ id: candidate.id, stars: candidate.stars, reason: "same commit as another repository" });
    commits.add(facts.sha);
    perOwner.set(owner, (perOwner.get(owner) ?? 0) + 1);
    accepted.push({ ...candidate, sha: facts.sha, ...(facts.directory === "." ? {} : { directory: facts.directory }), vueFiles: facts.vueFiles, dependencies: facts.dependencies });
  };
  await pool(ordered, numbers.concurrency, worker, () => accepted.length >= limit);

  const repos = selectBest(accepted, { limit, maxPerOwner: numbers["max-per-owner"] }).map(({ fullName: _fullName, ...repo }) => repo);
  const manifest = {
    format: "vue-doctor/corpus-manifest@1",
    generatedAt: new Date().toISOString(),
    criteria: {
      queries: SEARCH_QUERIES,
      minStars,
      pushedAfter,
      licenses: [...ALLOWED_LICENSES],
      minVueFiles: numbers["min-vue-files"],
      maxPerOwner: numbers["max-per-owner"],
      requires: "a package.json dependency Vue Doctor derives a Vue version from (vue, nuxt, quasar, vitepress, slidev), and enough .vue files below that package.json outside tests, fixtures, examples, docs, build output and dependencies; `directory` is the scanned sub-directory when the root is not the Vue project",
    },
    repos,
    rejected: rejected.sort((left, right) => (right.stars ?? 0) - (left.stars ?? 0)),
  };
  const output = path.resolve(values.output);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`, "utf-8");
  log(`Wrote ${repos.length} verified repositories (${rejected.length} rejected) to ${output}`);
  return 0;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      log(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    },
  );
}
