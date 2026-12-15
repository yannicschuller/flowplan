// An upstream revision as it looks in the fork's layout: move.mjs with
// modules.json and renames.json, then redirect-imports.mjs with redirects.json, committed in a
// scratch worktree. Used by sync-upstream.mjs (merge base and tip) and
// upstream-tests.mjs (the last reviewed upstream sha).
//
//   const scratch = openScratch();
//   try { const { sha, moverOut } = movedCommit(rev, "tip", scratch); } finally { closeScratch(scratch); }
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The fork itself: its typescript for the parser, its files the redirects point at.
const FORK = path.resolve(HERE, "../../..");
const git = (args, opts = {}) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28, ...opts }).trim();
export const upstreamSources = (rev) => git(["ls-tree", "-rz", "--name-only", rev, "--", "lib", "components"]).split("\0").filter(Boolean);

// A temporary folder with copies of the tools, so the run does not depend on the checkout changing under it.
export function openScratch() {
  const dir = mkdtempSync(path.join(tmpdir(), "flowplan-sync-"));
  try {
    for (const f of ["move.mjs", "ts-parse.mjs", "redirect-imports.mjs", "redirects.json", "modules.json", "renames.json"]) copyFileSync(path.join(HERE, f), path.join(dir, f));
    return { dir, worktrees: [] };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

export function closeScratch(scratch) {
  for (const dir of scratch.worktrees) {
    try {
      git(["worktree", "remove", "--force", dir]);
    } catch {}
  }
  rmSync(scratch.dir, { recursive: true, force: true });
}

// The move of one revision, as a commit in a scratch worktree. Throws with the mover's output when it fails.
// Returns { sha, moverOut (stdout of move.mjs: its warnings), redirected (stdout of redirect-imports.mjs) }.
export function movedCommit(rev, name, scratch) {
  const assigned = JSON.parse(readFileSync(path.join(scratch.dir, "modules.json"), "utf8"));
  const dir = path.join(scratch.dir, name);
  git(["worktree", "add", "--quiet", "--detach", dir, rev]);
  scratch.worktrees.push(dir);
  // The tool refuses map entries for files a tree does not have (app/: the CSS modules.json names).
  const tracked = new Set(git(["ls-tree", "-rz", "--name-only", rev, "--", "lib", "components", "app"]).split("\0"));
  const map = path.join(scratch.dir, `${name}.json`);
  writeFileSync(map, JSON.stringify(Object.fromEntries(Object.entries(assigned).filter(([f]) => tracked.has(f)))));
  // Likewise the renames of files this revision has (a rename of a file upstream added later).
  const { renames = [] } = JSON.parse(readFileSync(path.join(scratch.dir, "renames.json"), "utf8"));
  const present = new Set(renames.length ? git(["--literal-pathspecs", "ls-tree", "-rz", "--name-only", rev, "--", ...renames.map((r) => r.from)]).split("\0") : []);
  const renamesFile = path.join(scratch.dir, `${name}-renames.json`);
  writeFileSync(renamesFile, JSON.stringify({ renames: renames.filter((r) => present.has(r.from)) }));
  let moverOut;
  try {
    // The copied tool loads typescript (its comment parser) from the fork.
    moverOut = execFileSync("node", [path.join(scratch.dir, "move.mjs"), "--repo", dir, "--map", map, "--renames", renamesFile, "--all", "--ts-from", FORK], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    throw new Error(`move.mjs failed on ${rev}:\n${e.stdout ?? ""}${e.stderr ?? ""}`);
  }
  const redirected = execFileSync("node", [path.join(scratch.dir, "redirect-imports.mjs"), "--repo", dir, "--map", path.join(scratch.dir, "redirects.json"), "--ts-from", FORK, "--fork", FORK], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28 });
  git(["add", "-A"], { cwd: dir });
  git(["-c", "user.name=sync", "-c", "user.email=sync@invalid", "commit", "--no-verify", "-q", "-m", `moved ${rev}`], { cwd: dir });
  return { sha: git(["rev-parse", "HEAD"], { cwd: dir }), moverOut, redirected };
}
