#!/usr/bin/env node
// Merges an upstream ref whose sources still live in lib/ and components/
// into this tree, where they live in modules/.
//
//   node .claude/skills/sync-upstream/sync-upstream.mjs [--ref upstream/main] [--dry-run]
//
// A plain `git merge` conflicts on every changed import line and on every
// new upstream file. Instead the same deterministic move (move.mjs with
// modules.json) is applied to both the merge base and the upstream tip in
// scratch worktrees; the three-way merge of HEAD against those two moved
// trees then only conflicts where both sides changed the same content.
//
// Exports the fork moved from one file into another (redirects.json) are
// then re-pointed in both moved trees by redirect-imports.mjs, so callers'
// import lines match HEAD as well.
//
// Before merging (also with --dry-run) it prints the port list
// (port-list.mjs): what upstream changed in code the fork moved, split or
// rewrote. After a real merge the local branch upstream-moved gets a commit
// whose tree is the moved upstream tip.
//
// Before running: add every new upstream file under lib/ or components/
// (top level), and every app/*.css that lib/ or components/ import, to
// modules.json, and every new upstream file the lint rule
// anti-slop/test-file-names rejects by name (tests/x-mock.ts) to
// renames.json – the script lists the missing ones and stops.
// Result: one merge commit with parents HEAD and the upstream ref,
// fast-forwarded onto the current branch. With conflicts nothing is changed;
// the conflicted paths are printed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { forkPathOf, portList, render, upstreamCss } from "./port-list.mjs";
import { compareWarnings, renameProblems, renamesOf } from "./move.mjs";
import { closeScratch, movedCommit, openScratch, upstreamSources as sources } from "./moved-tree.mjs";

const argv = process.argv.slice(2);
let dry = false;
let ref;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--dry-run") dry = true;
  else if (argv[i] === "--ref" && !ref && argv[i + 1] && !argv[i + 1].startsWith("-")) ref = argv[++i];
  else {
    console.error("usage: sync-upstream.mjs [--ref <revision>] [--dry-run]");
    process.exit(2);
  }
}
ref ??= "upstream/main";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const git = (args, opts = {}) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28, ...opts }).trim();
const die = (msg) => {
  console.error(`sync-upstream: ${msg}`);
  process.exit(1);
};

if (git(["status", "--porcelain", "--untracked-files=no"])) die("the working tree has uncommitted changes");
const head = git(["rev-parse", "HEAD"]);
const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
const tip = git(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]);
const base = git(["merge-base", head, tip]);
if (base === tip) {
  console.log(`sync-upstream: ${ref} is already merged`);
  process.exit(0);
}

const assigned = JSON.parse(readFileSync(path.join(HERE, "modules.json"), "utf8"));
const renameRecord = JSON.parse(readFileSync(path.join(HERE, "renames.json"), "utf8"));
const badRenames = renameProblems(renameRecord);
if (badRenames.length) die(badRenames.join("\n"));
const renamed = renamesOf(renameRecord);
// Use the same folder rules and imported CSS detection as the port list.
// A failed classification must never be treated as a clean merge.
const importedCss = upstreamCss(tip);
const missing = new Map(); // upstream path → why it has no fork path
for (const file of [...sources(tip), ...importedCss]) {
  const why = forkPathOf(file, assigned, importedCss, renamed).unmapped;
  if (why) missing.set(file, why);
}
let report;
try {
  report = portList({ from: base, to: tip, importedCss });
} catch (e) {
  die(`the port list failed: ${e.message}`);
}
for (const item of report.items) {
  if (item.category === "unmapped" && !missing.has(item.file)) missing.set(item.file, item.note);
}
if (missing.size) die(`map these upstream paths in modules.json, move.mjs or renames.json first:\n  ${[...missing].map(([file, why]) => `${file}: ${why}`).join("\n  ")}`);
console.log(render(report, { skipAuto: true }));

const scratch = openScratch();
const moverOut = {}; // name → stdout of move.mjs (its warnings)
// The move of one revision, as a commit in a scratch worktree (moved-tree.mjs).
const moved = (rev, name) => {
  // A failure throws: the finally below removes the scratch worktrees (die() would exit past it).
  const out = movedCommit(rev, name, scratch);
  moverOut[name] = out.moverOut;
  console.log(`sync-upstream: ${name}: ${out.redirected.trim().split("\n").pop()}`);
  for (const line of out.redirected.split("\n")) if (/(CHECK|PORT) BY HAND/.test(line)) console.log(`sync-upstream: ${name}:${line}`);
  return out.sha;
};

let code = 0;
try {
  const movedBase = moved(base, "base");
  const movedTip = moved(tip, "tip");
  // Paths the mover left as is (globs, split folders): those new at the tip are this sync's to check.
  for (const line of compareWarnings(moverOut.base, moverOut.tip)) console.log(`sync-upstream: ${line}`);
  let out;
  try {
    out = git(["merge-tree", "--write-tree", "--name-only", `--merge-base=${movedBase}`, head, movedTip]);
  } catch (e) {
    if (e.status !== 1 || !e.stdout) throw e;
    console.error(`sync-upstream: conflicts – nothing was changed.\n${e.stdout}`);
    console.error(`Resolve them by hand in a worktree (the commits stay in the object store until gc):\n  git merge-tree --write-tree --merge-base=${movedBase} HEAD ${movedTip}\n  moved base ${movedBase}\n  moved tip  ${movedTip}`);
    code = 1;
    out = null;
  }
  if (out) {
    const tree = out.split("\n")[0];
    const count = report.commits;
    console.log(`sync-upstream: ${count} upstream commits (${base.slice(0, 8)}..${tip.slice(0, 8)}) merge without conflicts`);
    if (!dry) {
      if (git(["rev-parse", "HEAD"]) !== head || git(["rev-parse", "--abbrev-ref", "HEAD"]) !== branch || git(["status", "--porcelain", "--untracked-files=no"])) {
        throw new Error("checkout changed while preparing the merge; run sync again");
      }
      const message = `Merge ${ref} (${tip.slice(0, 8)}) into the modules layout\n\n${count} upstream commits, moved with .claude/skills/sync-upstream/move.mjs\nbefore the three-way merge (.claude/skills/sync-upstream/sync-upstream.mjs).\n\nUpstream-Reviewed: ${tip}\n\nCo-Authored-By: anhdd-kuro <13819766+anhdd-kuro@users.noreply.github.com>\nCo-Authored-By: Claude <noreply@anthropic.com>`;
      const commit = git(["commit-tree", tree, "-p", head, "-p", tip, "-m", message]);
      git(["merge", "--ff-only", commit]);
      console.log(`sync-upstream: ${commit.slice(0, 8)} – run pnpm install and the checks now`);
      // Mirror branch: one commit per sync with the moved upstream tip as its tree (the moved base first, on the first sync),
      // so `git diff upstream-moved~1 upstream-moved -- modules/<m>` shows upstream's change in fork paths.
      const mirror = (rev, tree, parent) => git(["commit-tree", `${tree}^{tree}`, ...(parent ? ["-p", parent] : []), "-m", `moved ${rev}`]);
      let previous = "";
      try {
        previous = git(["rev-parse", "--verify", "-q", "refs/heads/upstream-moved"]);
      } catch {} // first sync
      git(["update-ref", "refs/heads/upstream-moved", mirror(tip, movedTip, previous || mirror(base, movedBase, ""))]);
      console.log(`sync-upstream: upstream-moved → moved ${tip.slice(0, 8)}`);
    }
  }
} catch (e) {
  console.error(`sync-upstream: ${e.message}`);
  code = 1;
} finally {
  closeScratch(scratch);
}
process.exit(code);
