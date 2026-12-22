// scripts/bring-main.mjs: which conflicts it settles by itself, how it keeps
// both sides' migrations in modules/platform/db.ts and which version markers it moves to
// the next release.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore – plain JavaScript module
import { classify, nextRelease, replaceApiMarkers, replaceDocsMarkers, unionAdditions, unreleased } from "../scripts/bring-main.mjs";

test("bring-main: modules/platform/db.ts, generated files and locales are settled, everything else stops", () => {
  assert.equal(classify("modules/platform/db.ts"), "migrations");
  assert.equal(classify("locales/de.json"), "locale");
  assert.equal(classify("modules/ai/help-docs.json"), "generated");
  assert.equal(classify("docs/content/reference.json"), "generated");
  assert.equal(classify("sdk/typescript/flowplan.ts"), "generated");
  assert.equal(classify("modules/api/openapi.ts"), "other", "the OpenAPI texts are source, not generated");
  assert.equal(classify("lib/db-helpers.ts"), "other");
});

// A conflicting modules/platform/db.ts made by git itself, written with diff3 markers.
function conflict(base: string, ours: string, theirs: string) {
  const dir = mkdtempSync(join(tmpdir(), "bring-main-"));
  try {
    const files = [base, ours, theirs].map((text, i) => {
      const path = join(dir, `${i}.ts`);
      writeFileSync(path, text);
      return path;
    });
    try {
      execFileSync("git", ["merge-file", "--diff3", "-L", "HEAD", "-L", "base", "-L", "origin/main", files[1], files[0], files[2]], { stdio: "ignore" });
    } catch {
      // merge-file exits with the number of conflicts.
    }
    return readFileSync(files[1], "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const BASE = `function migrate(d) {
  migrateA(d);
  if (old) d.exec("x");
}
function migrateA(d) {
  d.exec("a");
}
`;

test("bring-main: both sides' new migrations are kept, main's first, functions closed", () => {
  const ours = BASE.replace("  migrateA(d);\n", "  migrateA(d);\n  migrateBranch(d);\n") + `function migrateBranch(d) {\n  d.exec("branch");\n}\n`;
  const theirs = BASE.replace("  migrateA(d);\n", "  migrateA(d);\n  migrateMain(d);\n") + `function migrateMain(d) {\n  d.exec("main");\n}\n`;
  const marked = conflict(BASE, ours, theirs);
  assert.match(marked, /^\|{7}/m, "written with diff3 markers");
  const { text, unresolved } = unionAdditions(marked);
  assert.equal(unresolved, 0);
  assert.doesNotMatch(text, /^(<{7}|={7}|>{7})/m);
  assert.ok(text.indexOf("migrateMain(d);") < text.indexOf("migrateBranch(d);"));
  assert.match(text, /function migrateMain\(d\) \{\n {2}d\.exec\("main"\);\n\}\nfunction migrateBranch\(d\) \{\n {2}d\.exec\("branch"\);\n\}\n$/);
  assert.equal((text.match(/{/g) ?? []).length, (text.match(/}/g) ?? []).length);
});

test("bring-main: a hunk whose sides share a trimmed closing brace gets one per function", () => {
  const marked = "x\n<<<<<<< HEAD\nfunction b() {\n  b;\n||||||| base\n=======\nfunction m() {\n  m;\n>>>>>>> origin/main\n}\n";
  const { text, unresolved } = unionAdditions(marked);
  assert.equal(unresolved, 0);
  assert.equal(text, "x\nfunction m() {\n  m;\n}\nfunction b() {\n  b;\n}\n");
});

test("bring-main: a conflict that changes existing lines stops", () => {
  const ours = BASE.replace(`d.exec("a")`, `d.exec("a2")`);
  const theirs = BASE.replace(`d.exec("a")`, `d.exec("a3")`);
  const marked = conflict(BASE, ours, theirs);
  const { text, unresolved } = unionAdditions(marked);
  assert.equal(unresolved, 1);
  assert.equal(text, marked);
  // Markers without a base (no diff3) are never guessed at.
  assert.equal(unionAdditions("<<<<<<< HEAD\na\n=======\nb\n>>>>>>> main\n").unresolved, 1);
});

test("bring-main: markers of an unreleased version become the next release", () => {
  assert.ok(unreleased("0.15.1", "0.15.0", "0.16.0"));
  assert.ok(!unreleased("0.15.0", "0.15.0", "0.16.0"), "released");
  assert.ok(!unreleased("0.16.0", "0.15.0", "0.16.0"), "already the next one");
  assert.ok(!unreleased("0.9.7", "0.15.0", "0.16.0"));
  assert.ok(!unreleased("0.15.10", "0.15.0", "0.15.1") && unreleased("0.15.2", "0.15.1", "0.15.10"), "numbers, not text");
  assert.equal(
    replaceDocsMarkers("## A {since=0.15.1}\n## B {since=0.15.0}\n## C {since=0.16.0}\n## D {since=0.15.2}", "0.15.0", "0.16.0"),
    "## A {since=0.16.0}\n## B {since=0.15.0}\n## C {since=0.16.0}\n## D {since=0.16.0}",
  );
  assert.equal(
    replaceApiMarkers(`.describe("Since 0.15.1 (#1): x"), "(since 0.15.1, #2)", "(since 0.14.4)", "since 0.17.0"`, "0.15.0", "0.16.0"),
    `.describe("Since 0.16.0 (#1): x"), "(since 0.16.0, #2)", "(since 0.14.4)", "since 0.17.0"`,
  );
  assert.equal(replaceDocsMarkers("{since=0.15.1}", "0.15.1", "0.15.2"), "{since=0.15.1}", "a patch after a release moves nothing");
});

test("bring-main: the next release comes from .claude/rules.md", () => {
  assert.match(nextRelease(readFileSync(join(import.meta.dirname, "..", ".claude/rules.md"), "utf8")) ?? "", /^\d+\.\d+\.\d+$/);
  assert.equal(nextRelease("- The next server release is **1.2.3** (a patch)"), "1.2.3");
  assert.equal(nextRelease("nothing"), null);
});
