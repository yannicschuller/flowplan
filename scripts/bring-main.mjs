// Brings main into a pull request's branch when the ruleset wants it up to
// date and the merge does not go through by itself:
//
//   node scripts/bring-main.mjs fix/some-branch
//
// merges origin/main into origin/<branch> in a scratch worktree (your own
// checkout is not touched) and settles conflicts the way the repository
// settles them:
// - generated files (scripts/regen.mjs) take main's version and are written
//   anew by `pnpm run regen`;
// - the catalogues in locales/ get both sides' keys (where both changed a
//   key, the branch's value), and `pnpm run regen` (which runs
//   `pnpm run i18n` first) then adds and drops keys to match the code;
// - modules/platform/db.ts: where both sides only added lines at the same place (new
//   migrate…() calls, new migration functions), both additions are kept,
//   main's first. A conflict that changes existing lines (SCHEMA_VERSION
//   raised on both sides, say) needs a person.
// Then the version markers of an unreleased version between the last
// release (package.json) and the next one (.claude/rules.md, "The next
// server release is **X.Y.Z**", or --since X.Y.Z) become the next one, in
// docs/content (`{since=…}`) and modules/api/openapi.ts ("since …"), and
// `pnpm run regen:docs` and `pnpm run regen` run. The merge is committed with
// the repository's trailers and pushed to the branch.
//
// Any other conflict stops the script with the files listed and the
// worktree left in place: resolve them there, `git add` them, then run
//   node scripts/bring-main.mjs <branch> --continue --worktree <dir>
//
// Options: --dry-run (everything but the push; the worktree stays),
// --worktree <dir> (where the scratch worktree goes), --since X.Y.Z,
// --trailer "<line>" (an extra commit trailer, repeatable).
// Needs git and node_modules in this checkout (pnpm install): they are hard-linked
// into the worktree for the regen step.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TRAILERS, classify as classifyGenerated, unionCatalogues } from "./combine-prs.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// How a conflicting file is settled: "locale", "generated", "migrations"
// (modules/platform/db.ts) or "other".
export function classify(path) {
  if (path === "modules/platform/db.ts") return "migrations";
  return classifyGenerated(path);
}

// Resolves the conflict hunks of a file written with diff3 markers
// (`git checkout --conflict=diff3`) where both sides only added lines at the
// same place (an empty base): both additions are kept, theirs (main) first.
// Returns { text, unresolved }: unresolved counts the hunks that changed
// existing lines; those stay as they were, markers included.
export function unionAdditions(text) {
  let unresolved = 0;
  const hunk = /^<{7}(?: [^\n]*)?\n([\s\S]*?)^\|{7}(?: [^\n]*)?\n([\s\S]*?)^={7}\n([\s\S]*?)^>{7}(?: [^\n]*)?\n/gm;
  const out = text.replace(hunk, (whole, ours, base, theirs) => {
    if (base.trim() !== "") {
      unresolved++;
      return whole;
    }
    let first = theirs;
    // Both sides added a function before the same closing brace: git keeps
    // that brace once after the hunk, so the first side needs its own.
    if (unclosed(theirs) && unclosed(ours)) first += "}\n";
    return first + ours;
  });
  // Anything still marked that the pattern did not take (no diff3 base).
  if (/^<{7}/m.test(out.replace(hunk, ""))) unresolved++;
  return { text: out, unresolved };
}
const unclosed = (s) => (s.match(/{/g) ?? []).length > (s.match(/}/g) ?? []).length;

const parse = (v) => v.split(".").map(Number);
function compare(a, b) {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}
// A version later than the last release but before the next one: a marker
// written when another next release was planned (0.15.1 before 0.16.0).
export const unreleased = (version, released, next) => compare(version, released) > 0 && compare(version, next) < 0;

// The docs' `{since=X.Y.Z}` markers of such a version become the next one.
export function replaceDocsMarkers(text, released, next) {
  return text.replace(/\{since=(\d+\.\d+\.\d+)\}/g, (m, v) => (unreleased(v, released, next) ? `{since=${next}}` : m));
}
// The same in the OpenAPI texts ("Since 0.15.1 (#…)", "since 0.15.1").
export function replaceApiMarkers(text, released, next) {
  return text.replace(/\b([Ss]ince )(\d+\.\d+\.\d+)\b/g, (m, word, v) => (unreleased(v, released, next) ? `${word}${next}` : m));
}

// The next server release from .claude/rules.md.
export function nextRelease(rules) {
  return /The next server release is \*\*(\d+\.\d+\.\d+)\*\*/.exec(rules)?.[1] ?? null;
}

function stop(message, code = 1) {
  console.error(`\n✗ ${message}`);
  process.exit(code);
}
const run = (cwd, cmd, args, options = {}) =>
  // Catalogues and modules/platform/db.ts are larger than the default 1 MB output buffer.
  spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...options });
function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 }).trim();
}

function options(argv) {
  const o = { branch: "", dryRun: false, resume: false, worktree: "", since: "", trailers: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") o.dryRun = true;
    else if (a === "--continue") o.resume = true;
    else if (a === "--worktree") o.worktree = argv[++i] ?? "";
    else if (a === "--since") o.since = argv[++i] ?? "";
    else if (a === "--trailer") o.trailers.push(argv[++i] ?? "");
    else if (a.startsWith("--")) stop(`Unknown option ${a}`);
    else if (!o.branch) o.branch = a;
    else stop(`One branch only (${o.branch}, ${a})`);
  }
  if (!o.branch || o.branch === "main") stop("Usage: node scripts/bring-main.mjs <branch> [--dry-run] [--worktree <dir>] [--since X.Y.Z] [--trailer <line>] [--continue]");
  if (o.since && !/^\d+\.\d+\.\d+$/.test(o.since)) stop(`--since wants X.Y.Z, not ${o.since}`);
  o.worktree = resolve(o.worktree || join(tmpdir(), `flowplan-bring-main-${o.branch.replace(/[^\w.-]+/g, "-")}`));
  return o;
}

// One side of a conflicting file (stage 2 the branch, 3 main), or null.
function stage(dir, n, path) {
  const r = run(dir, "git", ["show", `:${n}:${path}`]);
  if (r.error) stop(`Could not read ${path} (${n === 2 ? "branch" : "main"}): ${r.error.message}`);
  return r.status === 0 ? r.stdout : null;
}

// Settles one conflicting file; false when it needs a person.
function settle(dir, path) {
  const kind = classify(path);
  if (kind === "generated") {
    if (run(dir, "git", ["checkout", "--theirs", "--", path]).status !== 0 && run(dir, "git", ["checkout", "--ours", "--", path]).status !== 0) git(dir, ["rm", "-q", "--", path]);
    else git(dir, ["add", "--", path]);
    console.log(`  ${path}: main's version, written anew by pnpm run regen`);
    return true;
  }
  if (kind === "locale") {
    const ours = stage(dir, 2, path);
    const theirs = stage(dir, 3, path);
    const merged = unionCatalogues(theirs ? JSON.parse(theirs) : {}, ours ? JSON.parse(ours) : {});
    writeFileSync(join(dir, path), `${JSON.stringify(merged, null, 2)}\n`);
    git(dir, ["add", "--", path]);
    console.log(`  ${path}: both sides' keys`);
    return true;
  }
  if (kind === "migrations") {
    if (run(dir, "git", ["checkout", "--conflict=diff3", "--", path]).status !== 0) return false;
    const { text, unresolved } = unionAdditions(readFileSync(join(dir, path), "utf8"));
    writeFileSync(join(dir, path), text);
    if (unresolved) {
      console.log(`  ${path}: ${unresolved} conflict(s) change existing lines (left marked)`);
      return false;
    }
    git(dir, ["add", "--", path]);
    console.log(`  ${path}: both sides' additions kept`);
    return true;
  }
  return false;
}

function walk(dir, rel, out = []) {
  const full = join(dir, rel);
  if (!existsSync(full)) return out;
  for (const name of readdirSync(full)) {
    const path = join(rel, name);
    if (statSync(join(dir, path)).isDirectory()) walk(dir, path, out);
    else if (/\.mdx?$/.test(name)) out.push(path);
  }
  return out;
}

// Rewrites the unreleased markers; the files changed.
function markers(dir, released, next) {
  const changed = [];
  const apply = (path, fn) => {
    const full = join(dir, path);
    if (!existsSync(full)) return;
    const before = readFileSync(full, "utf8");
    const after = fn(before, released, next);
    if (after !== before) {
      writeFileSync(full, after);
      changed.push(path);
    }
  };
  for (const path of walk(dir, "docs/content")) apply(path, replaceDocsMarkers);
  apply("modules/api/openapi.ts", replaceApiMarkers);
  return changed;
}

function npm(dir, script) {
  console.log(`pnpm run ${script} …`);
  const r = run(dir, "pnpm", ["run", "-s", script], { stdio: "inherit" });
  if (r.status !== 0) stop(`pnpm run ${script} failed in ${dir}: fix it there, commit, and push by hand.`);
}

function main() {
  const o = options(process.argv.slice(2));
  const dir = o.worktree;
  const { branch } = o;

  if (!o.resume) {
    console.log(`Fetching main and ${branch} …`);
    const fetch = run(root, "git", ["fetch", "-q", "origin", "main", `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
    if (fetch.status !== 0) stop(`git fetch failed:\n${fetch.stderr}`);
    if (run(root, "git", ["merge-base", "--is-ancestor", "origin/main", `origin/${branch}`]).status === 0) {
      console.log(`✓ ${branch} has main already.`);
      return;
    }
    if (existsSync(dir)) {
      run(root, "git", ["worktree", "remove", "--force", dir]);
      rmSync(dir, { recursive: true, force: true });
    }
    run(root, "git", ["worktree", "prune"]);
    git(root, ["worktree", "add", "-q", "--detach", dir, `origin/${branch}`]);
    console.log(`Worktree ${dir} at origin/${branch} (${git(dir, ["rev-parse", "--short", "HEAD"])}).`);
    const merge = run(dir, "git", ["merge", "-q", "--no-ff", "--no-commit", "origin/main"]);
    const conflicts = git(dir, ["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
    if (merge.status !== 0 && !conflicts.length) stop(`Merging main failed:\n${merge.stdout}${merge.stderr}`);
    const left = conflicts.filter((path) => !settle(dir, path));
    if (left.length)
      stop(
        `Conflicts with main that need a person:\n${left.map((p) => `  ${p}`).join("\n")}\n` +
          `The rest is settled. Resolve these in ${dir}, \`git add\` them, then run\n` +
          `  node scripts/bring-main.mjs ${branch} --continue --worktree ${dir}${o.dryRun ? " --dry-run" : ""}`,
        2,
      );
  } else {
    if (!existsSync(dir)) stop(`No worktree at ${dir} to continue in.`);
    if (!existsSync(resolve(dir, git(dir, ["rev-parse", "--git-path", "MERGE_HEAD"])))) stop(`No merge in progress in ${dir}.`);
    const left = git(dir, ["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
    if (left.length) stop(`Still unresolved in ${dir}:\n${left.map((p) => `  ${p}`).join("\n")}`, 2);
  }

  const next = o.since || nextRelease(readFileSync(join(dir, ".claude/rules.md"), "utf8"));
  const released = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
  if (next) {
    const changed = markers(dir, released, next);
    if (changed.length) console.log(`Markers after ${released} and before ${next} now say ${next}: ${changed.join(", ")}`);
  } else console.warn("No next release in .claude/rules.md (and no --since): markers left as they are.");

  const modules = join(dir, "node_modules");
  const linked = !existsSync(modules);
  if (linked) {
    if (!existsSync(join(root, "node_modules"))) stop(`No node_modules in ${root} (pnpm install) for the regen step.`);
    // Hard links where cp can make them (fast, no space), else a link.
    if (run(dir, "cp", ["-al", join(root, "node_modules"), modules]).status !== 0) {
      rmSync(modules, { recursive: true, force: true });
      symlinkSync(join(root, "node_modules"), modules, "junction");
    }
  }
  try {
    npm(dir, "regen:docs");
    npm(dir, "regen");
  } finally {
    if (linked) rmSync(modules, { recursive: true, force: true });
    // Next.js rewrites these when tools load its config.
    run(dir, "git", ["checkout", "-q", "--", "next-env.d.ts", "tsconfig.json"]);
  }

  git(dir, ["add", "-A"]);
  const trailers = [...TRAILERS, ...o.trailers.filter(Boolean)];
  git(dir, ["commit", "-q", "-m", `Merge main into ${branch}`, "-m", trailers.join("\n")]);
  const head = git(dir, ["log", "--oneline", "-1"]);
  if (o.dryRun) {
    console.log(`\n✓ ${head} in ${dir} (dry run, not pushed). Push it with\n  git -C ${dir} push origin HEAD:refs/heads/${branch}`);
    return;
  }
  const push = run(dir, "git", ["push", "-q", "origin", `HEAD:refs/heads/${branch}`]);
  if (push.status !== 0) stop(`Push failed (the worktree stays in ${dir}):\n${push.stderr}`);
  console.log(`\n✓ ${branch}: pushed ${head}`);
  run(root, "git", ["worktree", "remove", "--force", dir]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
