// Combines open pull requests into one branch, for pull requests that keep
// falling behind each other (each merge puts the others behind main again,
// and the ruleset wants a branch up to date before it merges):
//
//   node scripts/combine-prs.mjs 1312 1327 1330
//
// makes the branch batch/1312-1327-1330 from origin/main and merges each
// pull request's head into it (refs/pull/N/head: forks too). Conflicts are
// settled the way the repository settles them:
// - generated files (scripts/regen.mjs: the SDK, the PostgreSQL schema,
//   facts.json, the help docs …) take either side and are written anew by
//   `npm run regen` at the end;
// - the catalogues in locales/ get both sides' keys (where both changed a
//   key, the pull request's value), and `npm run regen` – which runs
//   `npm run i18n` first – then adds and drops keys to match the code.
// Any other conflict stops the script with the files listed: resolve them,
// `git add` and `git commit --no-edit`, then run the same command again –
// pull requests already merged into the branch are skipped.
//
// It pushes nothing: at the end it prints the commands to push the branch
// and to open its pull request. Needs git, gh (for the titles; optional)
// and node_modules (npm ci) for `npm run regen`.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GENERATORS } from "./regen.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const TRAILERS = ["Co-Authored-By: Yannic Schuller <76843349+yannicschuller@users.noreply.github.com>", "Co-Authored-By: Claude <noreply@anthropic.com>"];

// What `npm run regen` writes on a branch (not the README's table, which
// only the bot on main regenerates); locales/ is handled on its own.
export const GENERATED = GENERATORS.filter(([, , , options]) => !options?.mainOnly)
  .flatMap(([, , paths]) => paths)
  .filter((path) => path !== "locales");

// How a conflicting file is settled: "locale", "generated" or "other".
export function classify(path) {
  if (/^locales\/.+\.json$/.test(path)) return "locale";
  if (GENERATED.some((out) => path === out || path.startsWith(`${out}/`))) return "generated";
  return "other";
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Both sides' keys; where both have a key with different values, theirs
// (the pull request being merged) – listed in `differing`.
export function unionCatalogues(ours, theirs, differing = [], prefix = "") {
  const out = { ...ours };
  for (const [key, value] of Object.entries(theirs)) {
    if (!(key in out)) out[key] = value;
    else if (isObject(out[key]) && isObject(value)) out[key] = unionCatalogues(out[key], value, differing, `${prefix}${key}.`);
    else if (JSON.stringify(out[key]) !== JSON.stringify(value)) {
      differing.push(`${prefix}${key}`);
      out[key] = value;
    }
  }
  return out;
}

function git(args, options = {}) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options }).trim();
}
// The catalogues in locales/ are larger than the default 1 MB output buffer:
// without a larger one, `git show` of a side is cut off and read as missing.
const tryGit = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
function stop(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

// owner/repo of the remote origin.
function repository() {
  const url = git(["remote", "get-url", "origin"]);
  const m = /github\.com[/:]([^/]+\/[^/.]+?)(?:\.git)?\/?$/.exec(url);
  return m ? m[1] : "yannicschuller/flowplan";
}

function pullRequest(repo, number) {
  const r = spawnSync("gh", ["api", `repos/${repo}/pulls/${number}`, "--jq", "[.title, .state, .head.ref] | @tsv"], { encoding: "utf8" });
  if (r.status !== 0) return { title: "", state: "unknown", head: "" };
  const [title, state, head] = r.stdout.trim().split("\t");
  return { title, state, head };
}

// One side of a conflicting file (stage 2 ours, 3 theirs), or null.
function stage(n, path) {
  const r = tryGit(["show", `:${n}:${path}`]);
  if (r.error) stop(`Could not read ${path} (${n === 2 ? "ours" : "theirs"}): ${r.error.message}`);
  return r.status === 0 ? r.stdout : null;
}

function settle(path) {
  const kind = classify(path);
  if (kind === "generated") {
    // Either side: `npm run regen` writes it anew at the end.
    if (tryGit(["checkout", "--ours", "--", path]).status !== 0 && tryGit(["checkout", "--theirs", "--", path]).status !== 0) git(["rm", "-q", "--", path]);
    else git(["add", "--", path]);
    console.log(`  ${path}: generated, written anew by npm run regen`);
    return;
  }
  const ours = stage(2, path);
  const theirs = stage(3, path);
  const differing = [];
  const merged = unionCatalogues(ours ? JSON.parse(ours) : {}, theirs ? JSON.parse(theirs) : {}, differing);
  writeFileSync(join(root, path), `${JSON.stringify(merged, null, 2)}\n`);
  git(["add", "--", path]);
  console.log(`  ${path}: both sides' keys${differing.length ? ` (the pull request's value for ${differing.length}: ${differing.slice(0, 5).join(", ")}${differing.length > 5 ? " …" : ""})` : ""}`);
}

function main() {
  const numbers = process.argv.slice(2);
  if (!numbers.length || numbers.some((n) => !/^\d+$/.test(n))) stop("Usage: node scripts/combine-prs.mjs <pull request number> [<number> …]");
  const repo = repository();
  const branch = `batch/${numbers.join("-")}`;
  if (existsSync(resolve(root, git(["rev-parse", "--git-path", "MERGE_HEAD"])))) stop("A merge is in progress: finish it (git commit --no-edit) or abort it (git merge --abort) first.");
  if (git(["status", "--porcelain", "--untracked-files=no"])) stop("The working tree has uncommitted changes: commit them first.");

  console.log(`Fetching main and ${numbers.map((n) => `#${n}`).join(", ")} …`);
  git(["fetch", "-q", "origin", "main", ...numbers.map((n) => `+refs/pull/${n}/head:refs/combine/${n}`)]);

  if (git(["rev-parse", "--abbrev-ref", "HEAD"]) !== branch) {
    if (tryGit(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).status === 0) stop(`The branch ${branch} exists already: \`git checkout ${branch}\` and run this again to go on, or delete it.`);
    git(["checkout", "-q", "--no-track", "-b", branch, "origin/main"]);
    console.log(`Branch ${branch} from origin/main (${git(["rev-parse", "--short", "HEAD"])}).`);
  } else console.log(`Going on with ${branch}.`);

  const titles = [];
  for (const n of numbers) {
    const pr = pullRequest(repo, n);
    titles.push(`- #${n}${pr.title ? ` ${pr.title}` : ""}`);
    if (tryGit(["merge-base", "--is-ancestor", `refs/combine/${n}`, "HEAD"]).status === 0) {
      console.log(`#${n}: already in ${branch}.`);
      continue;
    }
    if (pr.state !== "open" && pr.state !== "unknown") console.warn(`#${n} is ${pr.state}: merged anyway.`);
    console.log(`#${n}${pr.title ? ` (${pr.title})` : ""}: merging ${pr.head || `refs/pull/${n}/head`} …`);
    const merge = tryGit(["merge", "-q", "--no-ff", "--no-edit", "-m", `Merge #${n}${pr.title ? `: ${pr.title}` : ""}`, "-m", TRAILERS.join("\n"), `refs/combine/${n}`]);
    if (merge.status === 0) continue;
    const conflicts = git(["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
    if (!conflicts.length) stop(`Merging #${n} failed:\n${merge.stdout}${merge.stderr}`);
    for (const path of conflicts.filter((p) => classify(p) !== "other")) settle(path);
    const others = conflicts.filter((p) => classify(p) === "other");
    if (others.length)
      stop(
        `#${n} conflicts with what is in ${branch} in files that need a person:\n${others.map((p) => `  ${p}`).join("\n")}\n` +
          `Generated files and locales are settled already. Resolve these, \`git add\` them and \`git commit --no-edit\`, then run\n  node scripts/combine-prs.mjs ${numbers.join(" ")}\nagain to go on.`,
      );
    git(["commit", "-q", "--no-edit"]);
  }

  console.log("\nnpm run regen …");
  const regen = spawnSync("npm", ["run", "-s", "regen"], { cwd: root, stdio: "inherit" });
  if (regen.status !== 0) stop("npm run regen failed: fix it, commit, and run this again.");
  const outputs = ["locales", ...GENERATED];
  git(["add", "-A", "--", ...outputs]);
  if (git(["diff", "--cached", "--name-only"])) {
    git(["commit", "-q", "-m", `Regenerate generated files after combining ${numbers.map((n) => `#${n}`).join(", ")}`, "-m", TRAILERS.join("\n")]);
    console.log("Committed the regenerated files.");
  }

  const list = numbers.map((n) => `#${n}`).join(", ");
  const body = `Combines ${list} into one branch, so they reach main in one run instead of falling behind each other.\n\n${titles.join("\n")}`;
  const quote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  console.log(`\n✓ ${branch} has ${list}. Check it (npm run check:fast), then:\n`);
  console.log(`  git push -u origin ${branch}`);
  console.log(`  gh api repos/${repo}/pulls -f head=${quote(branch)} -f base=main -f title=${quote(`Combined: ${list}`)} -f body=${quote(body)} --jq .html_url`);
  console.log("\nThen turn on auto-merge for it, and close the single pull requests once it is merged (a squash merge leaves them open).");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
