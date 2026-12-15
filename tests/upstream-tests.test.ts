// Upstream's tests as the measure of a sync (.claude/skills/sync-upstream/upstream-tests.mjs):
// every upstream file under tests/ is upstream's, or rewrites.json says why the fork's differs
// and upstream-tests.json accepted that note against both versions. Without that, a fork edit
// could quietly drop the assertion that would catch a change the fork failed to port.
import test from "node:test";
import assert from "node:assert/strict";
import { accept, blobOf, check, lastReviewed, readFork, readLedger, readRewrites, reviewedOf } from "../.claude/skills/sync-upstream/upstream-tests.mjs";

type Problem = { file: string; kind: string; text: string };
const A = Buffer.from("upstream\n");
const A2 = Buffer.from("upstream, with a new assertion\n");
const B = Buffer.from("fork\n");
const B2 = Buffer.from("fork, one assertion less\n");
const ledger = { files: { "tests/a.test.ts": blobOf(A), "tests/b.test.ts": blobOf(A), "tests/c.test.ts": blobOf(A) }, accepted: {} };
const record = (from: string) => ({ from, names: [], to: [from], note: "why" });
const kinds = (r: { problems: Problem[] }) => r.problems.map((p) => [p.file, p.kind]);

test("the blob id is git's", () => {
  // `git hash-object` of the same content
  assert.equal(blobOf(A), "045951300cf4890e4273f294da20894d587b9ad1");
  assert.equal(blobOf(Buffer.from("")), "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
});

test("identical, recorded and accepted, changed or deleted without a record, stale record", () => {
  const files = new Map([
    ["tests/a.test.ts", A],
    ["tests/b.test.ts", B],
    ["tests/c.test.ts", null],
  ]);
  const read = (f: string) => files.get(f);
  const bare = check(ledger, [], read);
  assert.equal(bare.same, 1);
  assert.deepEqual(kinds(bare), [
    ["tests/b.test.ts", "changed"],
    ["tests/c.test.ts", "deleted"],
  ]);
  const rewrites = [record("tests/b.test.ts"), record("tests/c.test.ts")];
  // Recorded but never accepted: the note was not checked against these versions.
  assert.deepEqual(kinds(check(ledger, rewrites, read)), [
    ["tests/b.test.ts", "unchecked"],
    ["tests/c.test.ts", "unchecked"],
  ]);
  const accepted = accept(ledger, rewrites, read, ["tests/b.test.ts", "tests/c.test.ts"]);
  const ok = check(accepted, rewrites, read);
  assert.deepEqual([ok.same, ok.recorded, ok.problems.length], [1, 2, 0]);
  assert.throws(() => accept(ledger, [], read, ["tests/b.test.ts"]), /no rewrites\.json entry/);
  // Upstream's version again (upstream took the fork's fix, or the fork restored it): the record goes.
  const stale = check(ledger, [record("tests/a.test.ts")], read);
  assert.deepEqual(kinds(stale).filter(([f]) => f === "tests/a.test.ts"), [["tests/a.test.ts", "stale"]]);
});

test("an edit of a recorded test outside a sync is a problem until its note is accepted again", () => {
  const rewrites = [record("tests/b.test.ts")];
  const accepted = accept(ledger, rewrites, () => B, ["tests/b.test.ts"]);
  const files = new Map([
    ["tests/a.test.ts", A],
    ["tests/b.test.ts", B2],
    ["tests/c.test.ts", A],
  ]);
  const edited = check(accepted, rewrites, (f: string) => files.get(f));
  assert.deepEqual(kinds(edited), [["tests/b.test.ts", "edited"]]);
  assert.equal(check(accept(accepted, rewrites, (f: string) => files.get(f), ["tests/b.test.ts"]), rewrites, (f: string) => files.get(f)).problems.length, 0);
});

test("a sync that changes upstream's version of a recorded test makes it a problem until it is accepted", () => {
  const rewrites = [record("tests/b.test.ts")];
  const files = new Map([
    ["tests/a.test.ts", A],
    ["tests/b.test.ts", B],
    ["tests/c.test.ts", A],
  ]);
  const read = (f: string) => files.get(f);
  const before = accept(ledger, rewrites, read, ["tests/b.test.ts"]);
  // --write after the merge: new upstream blob, the acceptance kept.
  const after = { ...before, files: { ...before.files, "tests/b.test.ts": blobOf(A2) } };
  assert.deepEqual(kinds(check(after, rewrites, read)), [["tests/b.test.ts", "upstream"]]);
  assert.equal(check(accept(after, rewrites, read, ["tests/b.test.ts"]), rewrites, read).problems.length, 0);
});

test("the Upstream-Reviewed trailer: the first one, a full sha or a loud failure", () => {
  const sha = "cca7948eaee11e4346fecf15d26e9f4e7f64858f";
  assert.equal(reviewedOf(`Merge\n\nUpstream-Reviewed: ${sha}\n\nCo-Authored-By: x`), sha);
  assert.equal(reviewedOf(`Merge\n\nUpstream-Reviewed: ${sha}\nUpstream-Reviewed: ${"a".repeat(40)}`), sha);
  assert.equal(reviewedOf("no trailer"), null);
  assert.throws(() => reviewedOf("Upstream-Reviewed: cca7948e"), /not a full 40-character sha/);
});

test("every upstream test file is upstream's, or rewrites.json says why and the note is accepted", () => {
  const { problems } = check(readLedger(), readRewrites(), readFork);
  assert.deepEqual(
    problems.map((p: Problem) => `${p.kind} ${p.file} ${p.text}`),
    [],
    "see .claude/skills/sync-upstream/SKILL.md step 6 (node .claude/skills/sync-upstream/upstream-tests.mjs)",
  );
});

test("upstream-tests.json is of the last upstream merge", (t) => {
  const reviewed = lastReviewed();
  // Only a shallow clone lacks the merge commit; CI fetches the whole history (.github/workflows/ci.yml, unit).
  if (!reviewed) return t.skip("a shallow clone");
  assert.equal(readLedger().reviewed, reviewed, "run node .claude/skills/sync-upstream/upstream-tests.mjs --write after the merge");
});

test("renamed upstream test files are tracked under their fork path, and their names pass the lint rule", async () => {
  const { existsSync, readFileSync } = await import("node:fs");
  const { renameProblems } = await import("../.claude/skills/sync-upstream/move.mjs");
  const { misnamed } = await import("../.claude/skills/sync-upstream/test-file-names.mjs");
  const record = JSON.parse(readFileSync(".claude/skills/sync-upstream/renames.json", "utf8"));
  assert.deepEqual(renameProblems(record), []);
  const ledger = readLedger();
  const rewritten = new Set(readRewrites().map((r: { from: string }) => r.from));
  for (const { from, to } of record.renames) {
    assert.ok(existsSync(to), `${to} (renamed from ${from}) is missing`);
    assert.equal(misnamed(to, readFileSync(to, "utf8")), undefined, `${to} breaks anti-slop/test-file-names`);
    assert.ok(!existsSync(from), `${from} is renamed to ${to} but still exists`);
    if (!from.startsWith("tests/")) continue;
    // Keyed by the fork path, so a fork edit of the renamed file is compared with upstream's.
    assert.ok(!(from in ledger.files) && !(from in ledger.accepted), `upstream-tests.json still keys ${from}: run upstream-tests.mjs --write`);
    assert.ok(to in ledger.files, `upstream-tests.json has no ${to}: run upstream-tests.mjs --write`);
    assert.ok(!rewritten.has(from), `rewrites.json records ${from}: record its content change under ${to}`);
  }
});
