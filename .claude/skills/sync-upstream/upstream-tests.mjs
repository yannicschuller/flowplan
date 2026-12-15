#!/usr/bin/env node
// Upstream's tests as the measure of a sync: every upstream file under tests/
// stays as upstream wrote it (after move.mjs and redirect-imports.mjs, under
// its fork path: renames.json applies, tests/pexels-mock.ts is
// tests/pexels.test-utils.ts), or the
// fork's difference is recorded in rewrites.json (an entry whose `from` is the
// test file, `note` saying why) and acknowledged in upstream-tests.json. Then
// an upstream test that the merge brings fails when the fork did not port the
// code change it tests.
//
//   node .claude/skills/sync-upstream/upstream-tests.mjs [--write] [--from <sha>] [--accept <test file>…]
//
// --write rebuilds `files` of upstream-tests.json: the git blob of each file
// under tests/ in the moved tree of the last `Upstream-Reviewed:` sha (--from
// to override). Run it after every upstream merge. It keeps `accepted`, so a
// recorded file whose upstream blob changed shows as a problem until someone
// checked that the merge kept upstream's new lines and accepted it again.
//
// --accept records, for each named test file with a rewrites.json entry, the
// upstream blob and the fork blob its note was checked against. A later edit
// of the fork's file, or a new upstream version, makes it a problem again.
//
// Without --write it prints the report of check() against the committed
// upstream-tests.json; tests/upstream-tests.test.ts fails on every problem.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
export const LEDGER = path.join(HERE, "upstream-tests.json");
const COMMENT =
  "Written by upstream-tests.mjs. `files`: the git blob of every upstream file under tests/, in the fork's layout and under its fork path (move.mjs with modules.json and renames.json, redirect-imports.mjs), at `reviewed` (--write after each upstream merge). `accepted`: for each file the fork changes (its reason in rewrites.json), the upstream and fork blobs that reason was checked against (--accept). tests/upstream-tests.test.ts fails on any other difference.";
const git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }).trim();

// The id git gives a file's content.
export const blobOf = (buf) => createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");

// The trailer of the last upstream merge in a commit message → its sha. Throws on a malformed one.
export function reviewedOf(body) {
  const value = body.match(/^Upstream-Reviewed:[ \t]*(\S*)[ \t]*$/m)?.[1];
  if (value === undefined) return null;
  if (!/^[0-9a-f]{40}$/.test(value)) throw new Error(`Upstream-Reviewed: ${value} is not a full 40-character sha`);
  return value;
}

// The sha of the last upstream merge. null only when the history cannot have it (a shallow clone).
export function lastReviewed() {
  const body = git(["log", "-1", "--grep=^Upstream-Reviewed:", "--format=%B", "HEAD"]);
  const sha = reviewedOf(body);
  if (sha) return sha;
  if (git(["rev-parse", "--is-shallow-repository"]) === "true") return null;
  throw new Error("no Upstream-Reviewed: trailer in the log of HEAD");
}

// ledger: { files: { path: blob }, accepted: { path: { upstream, fork } } }; rewrites: rewrites.json's entries;
// read(path) → Buffer, or null when the fork has no such file. → { same, recorded, problems: [{ file, kind, text }] }
export function check(ledger, rewrites, read) {
  const why = new Set(rewrites.filter((r) => r.from?.startsWith("tests/")).map((r) => r.from));
  const accepted = ledger.accepted ?? {};
  const out = { same: 0, recorded: 0, problems: [] };
  const problem = (file, kind, text) => out.problems.push({ file, kind, text });
  for (const [file, blob] of Object.entries(ledger.files)) {
    const buf = read(file);
    const fork = buf ? blobOf(buf) : null;
    const ok = accepted[file];
    if (fork === blob) {
      if (why.has(file)) problem(file, "stale", "is upstream's again: remove its rewrites.json entry");
      else out.same++;
      continue;
    }
    if (!why.has(file)) {
      problem(file, buf ? "changed" : "deleted", buf ? "differs from upstream's and rewrites.json does not say why: restore upstream's version or record it" : "upstream has it, the fork deleted it, and rewrites.json does not say why: restore it or record it");
      continue;
    }
    if (!ok) problem(file, "unchecked", "is recorded in rewrites.json but not accepted: check the note, then --accept it");
    else if (ok.upstream !== blob) problem(file, "upstream", "upstream changed this recorded file: check that the merge kept upstream's new lines, update the note, then --accept it");
    else if (ok.fork !== fork) problem(file, "edited", "the fork's version changed since its note was checked: update the rewrites.json note, then --accept it");
    else out.recorded++;
  }
  for (const file of Object.keys(accepted)) if (!(file in ledger.files)) problem(file, "gone", "is accepted but upstream has no such test any more: remove it from `accepted` (--write does)");
  return out;
}

export function readLedger() {
  return JSON.parse(readFileSync(LEDGER, "utf8"));
}

export function readRewrites() {
  return JSON.parse(readFileSync(path.join(HERE, "rewrites.json"), "utf8")).rewrites;
}

export function readFork(file) {
  try {
    return readFileSync(path.join(ROOT, file));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

// The ledger with the named files accepted as they are now. Throws for a file without a record.
export function accept(ledger, rewrites, read, files) {
  const why = new Set(rewrites.map((r) => r.from));
  const accepted = { ...ledger.accepted };
  for (const file of files) {
    if (!(file in ledger.files)) throw new Error(`${file} is no upstream test file`);
    if (!why.has(file)) throw new Error(`${file} has no rewrites.json entry: record why first`);
    const buf = read(file);
    accepted[file] = { upstream: ledger.files[file], fork: buf ? blobOf(buf) : null };
  }
  return { ...ledger, accepted: sortKeys(accepted) };
}

const sortKeys = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
const save = (ledger) => writeFileSync(LEDGER, `${JSON.stringify({ $comment: COMMENT, reviewed: ledger.reviewed, files: ledger.files, accepted: ledger.accepted ?? {} }, null, 2)}\n`);

async function rebuild(from, previous) {
  const { closeScratch, movedCommit, openScratch } = await import("./moved-tree.mjs");
  const scratch = openScratch();
  try {
    const { sha } = movedCommit(from, "reviewed", scratch);
    const files = {};
    for (const line of git(["ls-tree", "-r", "-z", sha, "--", "tests"]).split("\0").filter(Boolean)) {
      const [meta, file] = line.split("\t");
      const [mode, type, blob] = meta.split(" ");
      if (type === "blob" && mode !== "120000") files[file] = blob;
    }
    // Acceptances stay (an upstream change to an accepted file is then a problem); those of files upstream dropped go.
    const accepted = Object.fromEntries(Object.entries(previous?.accepted ?? {}).filter(([f]) => f in files));
    return { reviewed: from, files, accepted };
  } finally {
    closeScratch(scratch);
  }
}

const MAIN = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (MAIN) {
  const argv = process.argv.slice(2);
  try {
    const from = argv.includes("--from") ? git(["rev-parse", argv[argv.indexOf("--from") + 1]]) : lastReviewed();
    if (!from) throw new Error("a shallow clone without the last upstream merge: pass --from");
    let ledger = argv.includes("--write") ? await rebuild(from, readLedger()) : readLedger();
    const toAccept = argv.includes("--accept") ? argv.slice(argv.indexOf("--accept") + 1).filter((a) => !a.startsWith("--")) : [];
    if (toAccept.length) ledger = accept(ledger, readRewrites(), readFork, toAccept);
    if (argv.includes("--write") || toAccept.length) save(ledger);
    if (ledger.reviewed !== from) console.log(`upstream-tests: upstream-tests.json is of ${ledger.reviewed.slice(0, 8)}, the last upstream merge is ${from.slice(0, 8)}: run with --write`);
    const r = check(ledger, readRewrites(), readFork);
    console.log(`upstream-tests: ${Object.keys(ledger.files).length} upstream files under tests/ · same ${r.same} · recorded ${r.recorded} · problems ${r.problems.length}`);
    for (const p of r.problems) console.log(`  ${p.kind.padEnd(10)}${p.file} ${p.text}`);
    process.exitCode = r.problems.length || ledger.reviewed !== from ? 1 : 0;
  } catch (e) {
    console.error(`upstream-tests: ${e.message}`);
    process.exitCode = 1;
  }
}
