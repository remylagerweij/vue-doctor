// Corpus discovery: finds the most-starred public Vue repositories with a permissive licence and pins their HEAD.
// Output is a repos file that `benchmark.mjs --repos-file` consumes. Needs a GitHub token (GITHUB_TOKEN) for the search API.
//
//   node scripts/corpus/discover.mjs [--limit 1000] [--min-stars 50] [--pushed-within-days 365] [--output corpus.json]
//
// The search API returns at most 1000 results per query, so the star range is split into windows that are queried in turn.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** Licences whose code may be scanned and quoted by link; the corpus only publishes aggregates. */
export const ALLOWED_LICENSES = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "MPL-2.0", "Unlicense", "0BSD", "CC0-1.0"]);

const log = (message) => process.stderr.write(`${message}\n`);

/** Turns search items into corpus entries; drops forks, archives, disabled repos, unknown licences and odd names. */
export const toCorpusEntries = (items) =>
  items
    .filter((item) => !item.fork && !item.archived && !item.disabled && ALLOWED_LICENSES.has(item.license?.spdx_id))
    .filter((item) => /^[\w.-]+\/[\w.-]+$/.test(item.full_name) && !item.full_name.split("/").some((part) => part === "." || part === ".."))
    .map((item) => ({
      id: item.full_name.replace("/", "__"),
      url: `https://github.com/${item.full_name}.git`,
      license: item.license.spdx_id,
      stars: item.stargazers_count,
    }));

const api = async (url, token) => {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28", "user-agent": "vue-doctor-corpus" },
    });
    if (response.ok) return response.json();
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    const limited = response.status === 403 || response.status === 429;
    if (limited && attempt < 5) {
      const waitMs = Math.min(Math.max(reset * 1000 - Date.now(), 5000), 120_000);
      log(`rate limited; waiting ${Math.round(waitMs / 1000)}s`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }
    throw new Error(`${url}: HTTP ${response.status}`);
  }
};

/** Resolves HEAD of the default branch without the REST API (no rate limit): `git ls-remote`. */
const resolveHead = (url) => {
  const result = spawnSync("git", ["ls-remote", url, "HEAD"], { encoding: "utf-8", timeout: 30_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  const sha = result.status === 0 ? result.stdout.split(/\s+/)[0] : "";
  return /^[0-9a-f]{40}$/.test(sha) ? sha : undefined;
};

export const main = async (argv = process.argv.slice(2)) => {
  const { values } = parseArgs({
    args: argv,
    options: {
      limit: { type: "string", default: "1000" },
      "min-stars": { type: "string", default: "50" },
      "pushed-within-days": { type: "string", default: "365" },
      output: { type: "string", default: "corpus.json" },
    },
    strict: true,
    allowPositionals: false,
  });
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is required for the GitHub search API.");
  const limit = Number(values.limit);
  const minStars = Number(values["min-stars"]);
  const pushedAfter = new Date(Date.now() - Number(values["pushed-within-days"]) * 86_400_000).toISOString().slice(0, 10);
  if (![limit, minStars].every(Number.isInteger)) throw new Error("--limit and --min-stars must be integers.");

  const seen = new Map();
  let upperStars; // exclusive upper bound of the current window
  while (seen.size < limit * 1.3) {
    const stars = upperStars === undefined ? `>=${minStars}` : `${minStars}..${upperStars - 1}`;
    const query = `language:Vue stars:${stars} pushed:>${pushedAfter} fork:false archived:false`;
    let lowest = Infinity;
    let received = 0;
    for (let page = 1; page <= 10; page++) {
      const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=100&page=${page}`;
      const body = await api(url, token);
      received += body.items.length;
      for (const entry of toCorpusEntries(body.items)) seen.set(entry.id, entry);
      for (const item of body.items) lowest = Math.min(lowest, item.stargazers_count);
      if (body.items.length < 100) break;
    }
    log(`window ${stars}: ${received} repos, ${seen.size} kept so far`);
    if (received < 1000 || !Number.isFinite(lowest) || lowest <= minStars || lowest === upperStars) break;
    upperStars = lowest + 1; // overlap by one star so ties at the boundary are not lost; `seen` de-duplicates
  }

  const repos = [];
  for (const entry of [...seen.values()].sort((left, right) => right.stars - left.stars)) {
    if (repos.length >= limit) break;
    const sha = resolveHead(entry.url);
    if (!sha) {
      log(`[${entry.id}] HEAD not resolvable, skipped`);
      continue;
    }
    repos.push({ ...entry, sha });
  }
  const output = path.resolve(values.output);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify({ generatedAt: new Date().toISOString(), query: { minStars, pushedAfter }, repos }, null, 2)}\n`, "utf-8");
  log(`Wrote ${repos.length} repos to ${output}`);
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
