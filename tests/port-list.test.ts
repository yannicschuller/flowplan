// The port list (.claude/skills/sync-upstream/port-list.mjs): upstream hunks attributed to
// top-level declarations and classified against the fork's provenance data,
// on inline fixtures (no upstream remote needed).
import { z } from "zod";
import test from "node:test";
import assert from "node:assert/strict";
import { analyzeFile, attribute, forkPathOf, locateHunks, parseFiles, parseHunks, portList, render } from "../.claude/skills/sync-upstream/port-list.mjs";
import { misnamed, nameKind } from "../.claude/skills/sync-upstream/test-file-names.mjs";
import type { JsonValue } from "../modules/shared/json-value";

type Item = { category: string; declaration?: string; kind?: string; to?: string; note?: string; derived?: boolean; diff?: string; hint?: { to: string; reasons: string[] }[]; at?: { hunk: string; at: { file: string; line: number }[]; in: string | null }[] };

const lines = (...xs: string[]) => `${xs.join("\n")}\n`;
// Upstream lib/journal-extras.ts before and after: a private helper changes, a
// function that uses it is added next to two moved exports, one unrelated
// function changes, one is removed and one added.
const BASE = lines(
  'import { db } from "./db";',
  "async function pageShields(id: string) {",
  "  return new Set([id]);",
  "}",
  "export async function shieldsCover(a: string) {",
  "  return (await pageShields(a)).size;",
  "}",
  'export const SHIELDED_FILE = "x";',
  "export function journalTitle() {",
  '  return "j";',
  "}",
  "export function oldHelper() {",
  "  return 1;",
  "}",
);
const TIP = lines(
  'import { db } from "./db";',
  'import { log } from "./log";',
  "async function pageShields(id: string) {",
  '  return new Set([id, "p"]);',
  "}",
  "export async function shieldsCover(a: string) {",
  "  return (await pageShields(a)).size;",
  "}",
  "// Whether the page is shielded.",
  "export async function pageShielded(id: string) {",
  "  return (await pageShields(id)).size > 0;",
  "}",
  'export const SHIELDED_FILE = "x";',
  "export function journalTitle() {",
  '  return "journal";',
  "}",
  "export function standalone() {",
  "  return 2;",
  "}",
);
const DIFF = lines(
  "diff --git a/lib/journal-extras.ts b/lib/journal-extras.ts",
  "--- a/lib/journal-extras.ts",
  "+++ b/lib/journal-extras.ts",
  '@@ -1,0 +2 @@ import { db } from "./db";',
  '+import { log } from "./log";',
  "@@ -3 +4 @@ async function pageShields(id: string) {",
  "-  return new Set([id]);",
  '+  return new Set([id, "p"]);',
  "@@ -7,0 +9,4 @@ export async function shieldsCover(a: string) {",
  "+// Whether the page is shielded.",
  "+export async function pageShielded(id: string) {",
  "+  return (await pageShields(id)).size > 0;",
  "+}",
  "@@ -10 +15 @@ export function journalTitle() {",
  '-  return "j";',
  '+  return "journal";',
  "@@ -12,2 +17,2 @@ export function journalTitle() {",
  "-export function oldHelper() {",
  "-  return 1;",
  "+export function standalone() {",
  "+  return 2;",
);
const FROM = "modules/journal/journal-extras.ts";
const TO = "modules/workspaces/page-locks.ts";
// The fork at HEAD: the lock code (with its private helper) lives in TO.
const FORK_TEXT = {
  [FROM]: lines('import { db } from "@/modules/platform/db";', "export function journalTitle() {", '  return "j";', "}", "export function standalone2() {}"),
  [TO]: lines("async function pageShields(id: string) {", "  return new Set([id]);", "}", "export async function shieldsCover(a: string) {}", 'export const SHIELDED_FILE = "x";'),
};
const REDIRECTS = [{ from: FROM, to: TO, names: ["shieldsCover", "SHIELDED_FILE"] }];

const parsed = parseFiles([
  { id: "base", file: "lib/journal-extras.ts", text: BASE },
  { id: "tip", file: "lib/journal-extras.ts", text: TIP },
  ...Object.entries(FORK_TEXT).map(([file, text]) => ({ id: file, file, text })),
]);
const hunks = parseHunks(DIFF).get("lib/journal-extras.ts");
type Decl = { names: string[] };
const namesIn = (decls: Decl[]) => new Set<string>(decls.flatMap((d) => d.names));
const forkNames = (overrides: Record<string, string | null> = {}) => ({
  names: (p: string): Set<string> | null => {
    if (p in overrides) return overrides[p] === null ? null : namesIn(parseFiles([{ id: p, file: p, text: overrides[p] }]).get(p));
    return parsed.has(p) ? namesIn(parsed.get(p)) : null;
  },
});
const analyze = (extra: Record<string, JsonValue | undefined> = {}): Item[] =>
  analyzeFile({ file: "lib/journal-extras.ts", status: "M", forkFile: FROM, baseDecls: parsed.get("base"), tipDecls: parsed.get("tip"), hunks, fork: forkNames(), redirects: REDIRECTS, ...extra });
const byName = (items: Item[]): Record<string, Item> => Object.fromEntries(items.map((i) => [i.declaration, i]));

test("independent rewrites preserve every destination and note once", () => {
  const rule = { from: FROM, to: FROM, names: ["journalTitle"], note: "SQL." };
  const rewrites = [rule, { ...rule, to: [FROM, TO], note: "Permissions." }, rule];
  const item = byName(analyze({ rewrites })).journalTitle;
  assert.equal(item.category, "rewritten");
  assert.equal(item.to, `${FROM}, ${TO}`);
  assert.equal(item.note, "SQL. Permissions.");
});

test("parseHunks reads -U0 hunks with omitted counts", () => {
  assert.deepEqual(
    hunks.map((h: { oldStart: number; oldCount: number; newStart: number; newCount: number }) => [h.oldStart, h.oldCount, h.newStart, h.newCount]),
    [[1, 0, 2, 1], [3, 1, 4, 1], [7, 0, 9, 4], [10, 1, 15, 1], [12, 2, 17, 2]],
  );
});

test("hunks are attributed to their enclosing declaration, leading comments included", () => {
  const got = Object.fromEntries(attribute(hunks, parsed.get("base"), parsed.get("tip")).map((c: { key: string; kind: string }) => [c.key, c.kind]));
  assert.deepEqual(got, {
    "(module scope)": "changed",
    pageShields: "changed",
    pageShielded: "added",
    journalTitle: "changed",
    oldHelper: "removed",
    standalone: "added",
  });
});

test("an added declaration that uses and sits next to moved code is new-in-split-file, with the destination as hint", () => {
  const items = byName(analyze());
  assert.equal(items.pageShielded.category, "new-in-split-file");
  assert.deepEqual(items.pageShielded.hint, [{ to: TO, reasons: ["uses pageShields", "next to shieldsCover", "next to SHIELDED_FILE"] }]);
  assert.match(items.pageShielded.diff ?? "", /\+export async function pageShielded/);
  assert.doesNotMatch(items.pageShielded.diff ?? "", /^-/m);
});

test("a private helper moved along with the exports is derived from the fork's files", () => {
  const items = byName(analyze());
  assert.equal(items.pageShields.category, "moved");
  assert.equal(items.pageShields.to, TO);
  assert.equal(items.pageShields.derived, true);
});

test("a moved name that its destination re-implemented is rewritten there", () => {
  const redirects = [{ ...REDIRECTS[0], names: [...REDIRECTS[0].names, "journalTitle"] }];
  const rewrites = [{ from: TO, to: TO, names: ["journalTitle"], note: "Drizzle: builder" }];
  const items = byName(analyze({ redirects, rewrites }));
  assert.equal(items.journalTitle.category, "rewritten");
  assert.equal(items.journalTitle.to, TO);
  assert.equal(items.journalTitle.note, "Drizzle: builder");
});

test("a name listed in redirects.json is moved", () => {
  const items = byName(analyze({ redirects: [{ ...REDIRECTS[0], names: [...REDIRECTS[0].names, "journalTitle"] }] }));
  assert.equal(items.journalTitle.category, "moved");
  assert.equal(items.journalTitle.to, TO);
});

test("what still lives in the fork file, or upstream removed, or is new and unrelated, is auto", () => {
  const items = byName(analyze());
  for (const name of ["(module scope)", "journalTitle", "oldHelper", "standalone"]) assert.equal(items[name].category, "auto", name);
});

test("top-level statements listed in rewrites.json as (module scope) are rewritten", () => {
  const rewrites = [{ from: FROM, names: ["(module scope)"], to: ["modules/journal/scan.ts"], note: "the loop moved into scan()." }];
  const items = byName(analyze({ rewrites }));
  assert.equal(items["(module scope)"].category, "rewritten");
  assert.equal(items["(module scope)"].to, "modules/journal/scan.ts");
  assert.equal(items["(module scope)"].note, "the loop moved into scan().");
  assert.equal(items.journalTitle.category, "auto");
});

test("a name listed in rewrites.json is rewritten, with the note and its own diff", () => {
  const rewrites = [{ from: FROM, names: ["journalTitle"], to: ["modules/journal/title.ts"], note: "the fork builds titles itself." }];
  const items = byName(analyze({ rewrites }));
  assert.equal(items.journalTitle.category, "rewritten");
  assert.equal(items.journalTitle.to, "modules/journal/title.ts");
  assert.equal(items.journalTitle.note, "the fork builds titles itself.");
  assert.equal(items.journalTitle.diff, ['@@ -10 +15 @@ export function journalTitle() {', '-  return "j";', '+  return "journal";'].join("\n"));
});

test("a changed declaration the fork deleted without a record is gone; so is everything in a deleted fork file", () => {
  const without = byName(analyzeFile({ file: "lib/journal-extras.ts", status: "M", forkFile: FROM, baseDecls: parsed.get("base"), tipDecls: parsed.get("tip"), hunks, fork: forkNames({ [FROM]: "export const other = 1;\n" }), redirects: REDIRECTS }));
  assert.equal(without.journalTitle.category, "gone");
  const deleted = analyzeFile({ file: "lib/journal-extras.ts", status: "M", forkFile: FROM, baseDecls: parsed.get("base"), tipDecls: parsed.get("tip"), hunks, fork: forkNames({ [FROM]: null }), redirects: [] });
  // A declaration upstream removed has nothing left to port.
  assert.deepEqual([...new Set(deleted.filter((i) => i.kind !== "removed").map((i) => i.category))], ["gone"]);
  assert.equal(byName(deleted).oldHelper.category, "auto");
});

test("a new upstream file is one auto item", () => {
  assert.deepEqual(analyzeFile({ file: "lib/x.ts", status: "A", forkFile: "modules/x/x.ts", hunks: [], fork: forkNames() }), [
    { category: "auto", file: "lib/x.ts", forkFile: "modules/x/x.ts", status: "A", declaration: "(new file)", kind: "added" },
  ]);
});

test("fork paths follow modules.json and move.mjs's folder rules", () => {
  const assigned = { "lib/db.ts": "platform", "app/chat.css": "chat" };
  assert.deepEqual(forkPathOf("lib/db.ts", assigned), { path: "modules/platform/db.ts" });
  assert.deepEqual(forkPathOf("components/chat/chat-view.tsx", assigned), { path: "modules/chat/ui/chat-view.tsx" });
  assert.deepEqual(forkPathOf("app/chat.css", assigned), { path: "modules/chat/ui/chat.css" });
  assert.deepEqual(forkPathOf("package.json", assigned), { path: "package.json" });
  assert.deepEqual(forkPathOf("lib/new-thing.ts", assigned), { unmapped: "not in modules.json" });
  assert.deepEqual(forkPathOf("lib/brand-new/x.ts", assigned), { unmapped: "no folder rule for lib/brand-new in move.mjs" });
  assert.match(forkPathOf("app/video.css", assigned, new Set(["app/video.css"])).unmapped ?? "", /style sheet/);
});

// The fork's own records: an upstream edit to one of these declarations
// must come back as rewritten, not merged as auto (or gone, for a removed one).
test("the declarations the Drizzle pilot re-implemented are recorded as rewritten", async () => {
  const { readFileSync } = await import("node:fs");
  const rewrites = JSON.parse(readFileSync(".claude/skills/sync-upstream/rewrites.json", "utf8")).rewrites;
  const recorded = {
    "modules/platform/db.ts": ["statement", "sqliteAll", "NOTIFICATION_INSERT", "notificationParams", "notificationParamIndex", "noteNotificationInsert"],
    "modules/study/study-stats.ts": ["placeholders"],
  };
  for (const [forkFile, names] of Object.entries(recorded)) {
    const decl = (name: string, n: number) => `export function ${name}() {\n  return ${n};\n}`;
    const base = lines(...names.map((name) => decl(name, 1)));
    const tip = lines(...names.map((name) => decl(name, 2)));
    const diff = lines(
      "diff --git a/lib/x.ts b/lib/x.ts",
      "--- a/lib/x.ts",
      "+++ b/lib/x.ts",
      ...names.flatMap((name, i) => [`@@ -${i * 3 + 2} +${i * 3 + 2} @@ export function ${name}() {`, "-  return 1;", "+  return 2;"]),
    );
    const files = parseFiles([
      { id: "base", file: "lib/x.ts", text: base },
      { id: "tip", file: "lib/x.ts", text: tip },
    ]);
    // The fork no longer has these names in the file (study-stats' placeholders is gone).
    const fork = { names: () => new Set<string>() };
    const items = analyzeFile({ file: "lib/x.ts", status: "M", forkFile, baseDecls: files.get("base"), tipDecls: files.get("tip"), hunks: parseHunks(diff).get("lib/x.ts"), fork, rewrites });
    assert.deepEqual(
      items.map((i) => [i.declaration, i.category]),
      names.map((name) => [name, "rewritten"]),
      forkFile,
    );
  }
});

// forgetQuotaPerson moved out of modules/ai/quota.ts into the leaf
// modules/platform/quota-forget.ts (redirects.json) and re-implemented there
// with the query builder: an upstream edit to it is rewritten in the new
// file, not in quota.ts, where it no longer lives.
test("forgetQuotaPerson is recorded as rewritten in modules/platform/quota-forget.ts", async () => {
  const { readFileSync } = await import("node:fs");
  const conf = (name: string) => JSON.parse(readFileSync(`.claude/skills/sync-upstream/${name}`, "utf8"));
  const decl = (n: number) => `export async function forgetQuotaPerson(userId: string) {\n  return ${n};\n}`;
  const files = parseFiles([
    { id: "base", file: "lib/ai/quota.ts", text: lines(decl(1)) },
    { id: "tip", file: "lib/ai/quota.ts", text: lines(decl(2)) },
  ]);
  const diff = lines("diff --git a/lib/ai/quota.ts b/lib/ai/quota.ts", "--- a/lib/ai/quota.ts", "+++ b/lib/ai/quota.ts", "@@ -2 +2 @@ export async function forgetQuotaPerson(userId: string) {", "-  return 1;", "+  return 2;");
  const fork = {
    names: (p: string) =>
      p === "modules/platform/quota-forget.ts" ? new Set(["forgetQuotaPerson"]) : p === "modules/ai/quota.ts" ? new Set(["quotaSettings"]) : null,
  };
  const items = analyzeFile({
    file: "lib/ai/quota.ts",
    status: "M",
    forkFile: "modules/ai/quota.ts",
    baseDecls: files.get("base"),
    tipDecls: files.get("tip"),
    hunks: parseHunks(diff).get("lib/ai/quota.ts"),
    fork,
    redirects: conf("redirects.json").redirects,
    rewrites: conf("rewrites.json").rewrites,
  });
  assert.deepEqual(
    items.map((i) => [i.declaration, i.category, i.to]),
    [["forgetQuotaPerson", "rewritten", "modules/platform/quota-forget.ts"]],
  );
});

// database/rows/publicRows were cut verbatim out of modules/api/api.ts into
// modules/databases/database-row.ts (api.ts re-exports them as a facade):
// they classify as moved there, with no rewrites.json entry naming them at
// the origin. captureProperties was cut into
// modules/databases/capture-properties.ts, where the fork's pairedDateField
// replaces upstream's endFieldOf/startFieldOf: those three classify as
// rewritten there, and its private PROPERTY_TYPES, found only in the
// destination, as moved (derived). clientSettings (no facade) stays moved.
test("the database-row and capture-properties cuts classify from the real redirects, rewrites and fork files", async () => {
  const { readFileSync } = await import("node:fs");
  const conf = (name: string) => JSON.parse(readFileSync(`.claude/skills/sync-upstream/${name}`, "utf8"));
  const redirects = conf("redirects.json").redirects;
  const rewrites = conf("rewrites.json").rewrites;
  assert.equal(
    rewrites.some((r: { from: string; names: string[] }) => r.from === "modules/api/api.ts" && r.names.some((n: string) => ["database", "rows", "publicRows"].includes(n))),
    false,
    "no policy rewrite for the verbatim database-row names",
  );
  const forkFiles = [
    "modules/api/api.ts",
    "modules/databases/database-row.ts",
    "modules/databases/database-settings.ts",
    "modules/databases/database-settings-store.ts",
    "modules/capture/desktop-capture.ts",
    "modules/databases/capture-properties.ts",
  ];
  const parsedFork = parseFiles(forkFiles.map((f) => ({ id: f, file: f, text: readFileSync(f, "utf8") })));
  const fork = { names: (p: string) => (parsedFork.has(p) ? namesIn(z.array(z.looseObject({ names: z.array(z.string()) })).parse(parsedFork.get(p))) : null) };
  const run = (file: string, forkFile: string, decls: { text: (n: number) => string[]; changed: number }[]) => {
    const build = (n: number) => lines(...decls.flatMap((d) => d.text(n)));
    const files = parseFiles([
      { id: "base", file, text: build(1) },
      { id: "tip", file, text: build(2) },
    ]);
    let at = 0;
    const hunksAt = decls.map((d) => {
      at += 1;
      const lineNo = at + d.changed;
      at += d.text(1).length - 1;
      return [`@@ -${lineNo} +${lineNo} @@`, `-  return 1;`, `+  return 2;`];
    });
    const diff = lines(`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, ...hunksAt.flat());
    return analyzeFile({ file, status: "M", forkFile, baseDecls: files.get("base"), tipDecls: files.get("tip"), hunks: parseHunks(diff).get(file), fork, redirects, rewrites });
  };
  const fn = (name: string) => ({ text: (n: number) => [`export async function ${name}() {`, `  return ${n};`, "}"], changed: 1 });
  const api = run("lib/api.ts", "modules/api/api.ts", [fn("database"), fn("rows"), fn("publicRows")]);
  assert.deepEqual(
    api.map((i) => [i.declaration, i.category, i.to]),
    [
      ["database", "moved", "modules/databases/database-row.ts"],
      ["rows", "moved", "modules/databases/database-row.ts"],
      ["publicRows", "moved", "modules/databases/database-row.ts"],
    ],
  );
  const capture = run("lib/desktop-capture.ts", "modules/capture/desktop-capture.ts", [
    { text: (n: number) => [`const PROPERTY_TYPES = ["date${n === 1 ? "" : "x"}"];`], changed: 0 },
    fn("captureProperties"),
    fn("endFieldOf"),
    fn("startFieldOf"),
  ]);
  assert.deepEqual(
    capture.map((i) => [i.declaration, i.category, i.to, i.derived ?? false]),
    [
      ["PROPERTY_TYPES", "moved", "modules/databases/capture-properties.ts", true],
      ["captureProperties", "rewritten", "modules/databases/capture-properties.ts", false],
      ["endFieldOf", "rewritten", "modules/databases/capture-properties.ts", false],
      ["startFieldOf", "rewritten", "modules/databases/capture-properties.ts", false],
    ],
  );
  assert.match(capture[1].note ?? "", /pairedDateField/);
  const settings = run("lib/database-settings.ts", "modules/databases/database-settings.ts", [fn("clientSettings")]);
  assert.deepEqual(
    settings.map((i) => [i.declaration, i.category, i.to]),
    [["clientSettings", "moved", "modules/databases/database-settings-store.ts"]],
  );
});

// VECTOR_TABLE/TRIGGER/FUNCTIONS moved out of modules/platform/vector-store.ts
// into the leaf modules/platform/vector-names.ts, which vector-store.ts
// re-exports them from, so a pg_dump backup (modules/platform/pg-backup.ts)
// names them without loading the vector store. Their upstream origin is
// lib/ai/vector-store.ts: an upstream edit to a moved name lands in
// vector-names.ts. ensureVectorStore was rewritten in place. vectorStoreActive stays automatic.
test("VECTOR_TABLE/TRIGGER/FUNCTIONS are recorded in modules/platform/vector-names.ts at their upstream origin", async () => {
  const { readFileSync } = await import("node:fs");
  const conf = (name: string) => JSON.parse(readFileSync(`.claude/skills/sync-upstream/${name}`, "utf8"));
  const forkSets = new Map([
    ["modules/platform/vector-store.ts", ["ensureVectorStore", "vectorStoreActive"]],
    ["modules/platform/vector-names.ts", ["VECTOR_TABLE", "VECTOR_TRIGGER", "VECTOR_FUNCTIONS"]],
  ]);
  const fork = { names: (p: string) => (forkSets.has(p) ? new Set(forkSets.get(p)) : null) };
  const file = "lib/ai/vector-store.ts";
  const names = ["VECTOR_TABLE", "VECTOR_TRIGGER", "VECTOR_FUNCTIONS", "ensureVectorStore", "vectorStoreActive"];
  const decl = (n: number) => (name: string) => `export async function ${name}() {\n  return ${n};\n}`;
  const files = parseFiles([
    { id: "base", file, text: lines(...names.map(decl(1))) },
    { id: "tip", file, text: lines(...names.map(decl(2))) },
  ]);
  const diff = lines(
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    ...names.flatMap((name, i) => [`@@ -${i * 3 + 2} +${i * 3 + 2} @@ export async function ${name}() {`, "-  return 1;", "+  return 2;"]),
  );
  const items = analyzeFile({
    file,
    status: "M",
    forkFile: "modules/platform/vector-store.ts",
    baseDecls: files.get("base"),
    tipDecls: files.get("tip"),
    hunks: parseHunks(diff).get(file),
    fork,
    redirects: conf("redirects.json").redirects,
    rewrites: conf("rewrites.json").rewrites,
  });
  assert.deepEqual(
    items.map((i) => [i.declaration, i.category, i.to]),
    [
      ["VECTOR_TABLE", "moved", "modules/platform/vector-names.ts"],
      ["VECTOR_TRIGGER", "moved", "modules/platform/vector-names.ts"],
      ["VECTOR_FUNCTIONS", "moved", "modules/platform/vector-names.ts"],
      ["ensureVectorStore", "rewritten", "modules/platform/vector-store.ts"],
      ["vectorStoreActive", "auto", undefined],
    ],
  );
});

// visibleFields/readableDatabase moved out of
// modules/record-access/field-access.ts into
// modules/database-model/visible-fields.ts, the composition of field-access
// with the guest tags: field-access no longer loads guest-tags, which leaves
// the database runtime cycle. Their upstream origin is lib/field-access.ts:
// an upstream edit to a moved name lands in visible-fields.ts; the name that
// stayed (hiddenFieldsFor) keeps its file.
test("visibleFields/readableDatabase are recorded in modules/database-model/visible-fields.ts at their upstream origin", async () => {
  const { readFileSync } = await import("node:fs");
  const conf = (name: string) => JSON.parse(readFileSync(`.claude/skills/sync-upstream/${name}`, "utf8"));
  const forkSets = new Map([
    ["modules/record-access/field-access.ts", ["hiddenFieldsFor", "stripCells"]],
    ["modules/database-model/visible-fields.ts", ["visibleFields", "readableDatabase"]],
  ]);
  const fork = { names: (p: string) => (forkSets.has(p) ? new Set(forkSets.get(p)) : null) };
  const file = "lib/field-access.ts";
  const names = ["visibleFields", "readableDatabase", "hiddenFieldsFor"];
  const decl = (n: number) => (name: string) => `export async function ${name}() {\n  return ${n};\n}`;
  const files = parseFiles([
    { id: "base", file, text: lines(...names.map(decl(1))) },
    { id: "tip", file, text: lines(...names.map(decl(2))) },
  ]);
  const diff = lines(
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    ...names.flatMap((name, i) => [`@@ -${i * 3 + 2} +${i * 3 + 2} @@ export async function ${name}() {`, "-  return 1;", "+  return 2;"]),
  );
  const items = analyzeFile({
    file,
    status: "M",
    forkFile: "modules/record-access/field-access.ts",
    baseDecls: files.get("base"),
    tipDecls: files.get("tip"),
    hunks: parseHunks(diff).get(file),
    fork,
    redirects: conf("redirects.json").redirects,
    rewrites: conf("rewrites.json").rewrites,
  });
  assert.deepEqual(
    items.map((i) => [i.declaration, i.category, i.to]),
    [
      ["visibleFields", "moved", "modules/database-model/visible-fields.ts"],
      ["readableDatabase", "moved", "modules/database-model/visible-fields.ts"],
      ["hiddenFieldsFor", "auto", undefined],
    ],
  );
});

// noteWorkerRun moved out of modules/platform/ops-events.ts into
// modules/platform/worker-run-notes.ts: it was ops-events' only use of
// error-details (captureWorkerError), and its callers are the workers
// themselves, outside the database runtime cycle, so ops-events leaves
// error-details behind and error-details leaves the cycle. Their upstream
// origin is lib/ops-events.ts: an upstream edit to the moved name lands in
// worker-run-notes.ts. recordOpsEvent was rewritten in place. flushOpsEvents stays automatic.
test("noteWorkerRun is recorded in modules/platform/worker-run-notes.ts at its upstream origin", async () => {
  const { readFileSync } = await import("node:fs");
  const conf = (name: string) => JSON.parse(readFileSync(`.claude/skills/sync-upstream/${name}`, "utf8"));
  const forkSets = new Map([
    ["modules/platform/ops-events.ts", ["recordOpsEvent", "flushOpsEvents"]],
    ["modules/platform/worker-run-notes.ts", ["noteWorkerRun"]],
  ]);
  const fork = { names: (p: string) => (forkSets.has(p) ? new Set(forkSets.get(p)) : null) };
  const file = "lib/ops-events.ts";
  const names = ["noteWorkerRun", "recordOpsEvent", "flushOpsEvents"];
  const decl = (n: number) => (name: string) => `export async function ${name}() {\n  return ${n};\n}`;
  const files = parseFiles([
    { id: "base", file, text: lines(...names.map(decl(1))) },
    { id: "tip", file, text: lines(...names.map(decl(2))) },
  ]);
  const diff = lines(
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    ...names.flatMap((name, i) => [`@@ -${i * 3 + 2} +${i * 3 + 2} @@ export async function ${name}() {`, "-  return 1;", "+  return 2;"]),
  );
  const items = analyzeFile({
    file,
    status: "M",
    forkFile: "modules/platform/ops-events.ts",
    baseDecls: files.get("base"),
    tipDecls: files.get("tip"),
    hunks: parseHunks(diff).get(file),
    fork,
    redirects: conf("redirects.json").redirects,
    rewrites: conf("rewrites.json").rewrites,
  });
  // noteWorkerRun's body is the fork's Drizzle version, so at its new file
  // it classifies as rewritten there (redirect + rewrites at the destination).
  assert.deepEqual(
    items.map((i) => [i.declaration, i.category, i.to]),
    [
      ["noteWorkerRun", "rewritten", "modules/platform/worker-run-notes.ts"],
      ["recordOpsEvent", "rewritten", "modules/platform/ops-events.ts"],
      ["flushOpsEvents", "auto", undefined],
    ],
  );
});

// The lock checks moved out of modules/page-locks/page-locks.ts and
// modules/page-locks/protected-pages.ts into the leaf
// modules/workspaces/page-lock-check.ts, which both re-exporting files
// re-export them from. Their upstream origins are lib/journal-extras.ts
// (the page-locks split's source file) and lib/protected-pages.ts: an
// upstream edit to a moved name is moved/rewritten in page-lock-check.ts,
// not in the re-exporting file, and names that stayed keep their files.
// The protected pages' tree (anyProtected, protectedRoots, withDescendants,
// protectedTreeIds, lockedProtectedRoots) left protected-pages.ts for the
// leaf protected-tree.ts at the same origin, lib/protected-pages.ts, and
// encryptedPageIds left e2ee-server.ts for e2ee-encrypted.ts at its origin
// lib/e2ee-server.ts. journalSettings left journal-extras.ts for
// journal-options.ts (the settings cut), at the same origin.
test("the page-lock checks are recorded in modules/workspaces/page-lock-check.ts at their upstream origins", async () => {
  const { readFileSync } = await import("node:fs");
  const conf = (name: string) => JSON.parse(readFileSync(`.claude/skills/sync-upstream/${name}`, "utf8"));
  const assigned = conf("modules.json");
  assert.deepEqual(forkPathOf("lib/journal-extras.ts", assigned), { path: "modules/journal/journal-extras.ts" });
  assert.deepEqual(forkPathOf("lib/protected-pages.ts", assigned), { path: "modules/page-locks/protected-pages.ts" });
  assert.deepEqual(forkPathOf("lib/e2ee-server.ts", assigned), { path: "modules/auth/e2ee-server.ts" });
  const CHECK = "modules/workspaces/page-lock-check.ts";
  const LOCK = "modules/workspaces/page-locks.ts";
  const TREE = "modules/workspaces/protected-tree.ts";
  const ENCRYPTED = "modules/workspaces/e2ee-encrypted.ts";
  const forkSets = new Map([
    ["modules/document-model/journal-options.ts", ["journalSettings"]],
    [LOCK, ["inPinJournal", "pinJournalPageIds", "PIN_JOURNAL_NOT_SHARED", "shieldsCover", "pageShielded", "SHIELDED_FILE", "lockedPageIds"]],
    ["modules/notifications/locked-notification.ts", ["LOCKED_NOTICE", "lockedNotification"]],
    [CHECK, ["PROTECTED_LOCKED", "PROTECTED_TOKEN", "spaceUnlocked", "unlockedUntil", "settingsRow", "journalUnlockRow", "PageLock", "pageLock", "journalUnlock", "lockingJournal", "journalLocked", "requireUnlocked"]],
    ["modules/page-locks/protected-pages.ts", ["spaceProtection", "unlockFor", "unlockSpace"]],
    [TREE, ["anyProtected", "protectedRoots", "withDescendants", "protectedTreeIds", "lockedProtectedRoots"]],
    ["modules/auth/e2ee-server.ts", ["identityOf"]],
    [ENCRYPTED, ["encryptedPageIds"]],
  ]);
  const fork = { names: (p: string) => (forkSets.has(p) ? new Set(forkSets.get(p)) : null) };
  const classify = (file: string, names: string[]): Item[] => {
    const forkFile = z.looseObject({ path: z.string() }).parse(forkPathOf(file, assigned)).path;
    const decl = (n: number) => (name: string) => `export async function ${name}() {\n  return ${n};\n}`;
    const files = parseFiles([
      { id: "base", file, text: lines(...names.map(decl(1))) },
      { id: "tip", file, text: lines(...names.map(decl(2))) },
    ]);
    const diff = lines(
      `diff --git a/${file} b/${file}`,
      `--- a/${file}`,
      `+++ b/${file}`,
      ...names.flatMap((name, i) => [`@@ -${i * 3 + 2} +${i * 3 + 2} @@ export async function ${name}() {`, "-  return 1;", "+  return 2;"]),
    );
    return analyzeFile({
      file,
      status: "M",
      forkFile,
      baseDecls: files.get("base"),
      tipDecls: files.get("tip"),
      hunks: parseHunks(diff).get(file),
      fork,
      redirects: conf("redirects.json").redirects,
      rewrites: conf("rewrites.json").rewrites,
    });
  };

  const journalNames = ["settingsRow", "PageLock", "pageLock", "journalUnlock", "lockingJournal", "journalLocked", "requireUnlocked", "journalUnlockRow", "inPinJournal", "pinJournalPageIds", "lockedPageIds", "journalSettings"];
  const journal = classify("lib/journal-extras.ts", journalNames);
  assert.deepEqual(
    journal.map((i) => [i.declaration, i.category, i.to]),
    [
      ["settingsRow", "rewritten", CHECK],
      ["PageLock", "moved", CHECK],
      ["pageLock", "rewritten", CHECK],
      ["journalUnlock", "rewritten", CHECK],
      ["lockingJournal", "moved", CHECK],
      ["journalLocked", "moved", CHECK],
      ["requireUnlocked", "moved", CHECK],
      ["journalUnlockRow", "moved", CHECK],
      ["inPinJournal", "moved", LOCK],
      ["pinJournalPageIds", "rewritten", LOCK],
      ["lockedPageIds", "rewritten", LOCK],
      ["journalSettings", "rewritten", "modules/document-model/journal-options.ts"],
    ],
  );
  // journalUnlockRow is the fork's private helper: derived from the leaf's names.
  assert.equal(byName(journal).journalUnlockRow.derived, true);

  const protectedNames = ["PROTECTED_LOCKED", "PROTECTED_TOKEN", "spaceUnlocked", "unlockedUntil", "anyProtected", "protectedRoots", "withDescendants", "protectedTreeIds", "lockedProtectedRoots", "unlockSpace"];
  const prot = classify("lib/protected-pages.ts", protectedNames);
  assert.deepEqual(
    prot.map((i) => [i.declaration, i.category, i.to]),
    [
      ["PROTECTED_LOCKED", "moved", CHECK],
      ["PROTECTED_TOKEN", "moved", CHECK],
      ["spaceUnlocked", "rewritten", CHECK],
      ["unlockedUntil", "rewritten", CHECK],
      ["anyProtected", "rewritten", TREE],
      ["protectedRoots", "rewritten", TREE],
      ["withDescendants", "rewritten", TREE],
      ["protectedTreeIds", "moved", TREE],
      ["lockedProtectedRoots", "rewritten", TREE],
      ["unlockSpace", "auto", undefined],
    ],
  );

  const e2ee = classify("lib/e2ee-server.ts", ["encryptedPageIds", "identityOf"]);
  assert.deepEqual(
    e2ee.map((i) => [i.declaration, i.category, i.to]),
    [
      ["encryptedPageIds", "rewritten", ENCRYPTED],
      ["identityOf", "rewritten", "modules/auth/e2ee-server.ts"],
    ],
  );
});

// ---------------------------------------------------------------- style sheets
// A style sheet is attributed rule by rule (css-rules.mjs); CSS entries of
// rewrites.json (a module converted to Tailwind) make its rules `rewritten`.
const { analyzeCssFile } = await import("../.claude/skills/sync-upstream/port-list.mjs");
const cssRulesModule = await import("../.claude/skills/sync-upstream/css-rules.mjs");
const { cssRulesOf } = cssRulesModule;
const { execFileSync } = await import("node:child_process");
const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");

// `git diff -U0` of two texts, as the port list reads it for `file`.
function diffOf(file: string, base: string, tip: string) {
  const dir = mkdtempSync(join(tmpdir(), "flowplan-port-list-css-"));
  try {
    writeFileSync(join(dir, "a"), base);
    writeFileSync(join(dir, "b"), tip);
    let out = "";
    try {
      execFileSync("git", ["diff", "--no-index", "-U0", "a", "b"], { cwd: dir, encoding: "utf8" });
    } catch (e) {
      out = z.looseObject({ stdout: z.string() }).parse(e).stdout; // exit 1: they differ
    }
    return parseHunks(out.replaceAll("a/a", `a/${file}`).replaceAll("b/b", `b/${file}`)).get(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const CSS_BASE = lines(
  "/* The html viewer. */",
  "",
  "/* Its frame. */",
  ".html-viewer-frame {",
  "  border: 0;",
  "}",
  ".html-viewer-bar, .html-viewer-tools {",
  "  gap: 6px;",
  "}",
  "@media (max-width: 600px) {",
  "  .html-viewer-bar {",
  "    gap: 4px;",
  "  }",
  "}",
  ".page-title {",
  "  font-weight: 600;",
  "}",
);
const CSS_TIP = lines(
  "/* The html viewer, redone. */",
  "",
  "/* Its frame. */",
  ".html-viewer-frame {",
  "  border: 1px solid var(--border);",
  "}",
  ".html-viewer-bar, .html-viewer-tools {",
  "  gap: 6px;",
  "}",
  "@media (max-width: 600px) {",
  "  .html-viewer-bar {",
  "    gap: 2px;",
  "  }",
  "}",
  ".page-title {",
  "  font-weight: 700;",
  "}",
  ".html-viewer-empty {",
  "  color: var(--muted);",
  "}",
);
const CSS_FILE = "modules/viewers/ui/html-viewer.css";
const cssHunks = diffOf(CSS_FILE, CSS_BASE, CSS_TIP);
const analyzeCss = (extra: Record<string, JsonValue | undefined> = {}): Item[] =>
  analyzeCssFile({ file: CSS_FILE, status: "M", forkFile: CSS_FILE, baseRules: cssRulesOf(CSS_BASE), tipRules: cssRulesOf(CSS_TIP), hunks: cssHunks, forkExists: true, ...extra });
const VIEWER_TSX = "modules/viewers/ui/html-viewer.tsx";

// css-rules.mjs compares each selector of a rule on its own; a whole key
// ("@media … › .a, .b") in `selectors` never matches and hides nothing.
test("a style record names single selectors, without their media query", async () => {
  const { readFileSync } = await import("node:fs");
  const { rewrites } = z.object({ rewrites: z.array(z.object({ from: z.string().optional(), selectors: z.array(z.string()).optional() })) }).parse(JSON.parse(readFileSync(".claude/skills/sync-upstream/rewrites.json", "utf8")));
  const dead = rewrites.flatMap(({ from, selectors = [] }) => selectors.filter((selector) => selector.includes(" › ") || cssRulesOf(`${selector} {}`)[0]?.selectors.length !== 1).map((selector) => `${from}: ${selector}`));
  assert.deepEqual(dead, []);
});

test("a style sheet's rules: selector keys inside their at-rules, comments right above, classes", () => {
  const rules = cssRulesOf(CSS_BASE);
  assert.deepEqual(
    rules.map((r: { key: string; ranges: number[][] }) => [r.key, r.ranges]),
    [
      [".html-viewer-frame", [[3, 6]]],
      [".html-viewer-bar, .html-viewer-tools", [[7, 9]]],
      // The @media header line governs the rule: a change to it is the rule's change.
      ["@media (max-width: 600px) › .html-viewer-bar", [[10, 10], [11, 13]]],
      [".page-title", [[15, 17]]],
    ],
  );
  assert.deepEqual(rules[1].classes, ["html-viewer-bar", "html-viewer-tools"]);
  // The same selector twice is one entry with two ranges; @keyframes is one unit.
  const twice = cssRulesOf(".a { color: red }\n.b {}\n.a { gap: 0 }\n@keyframes spin { to { rotate: 1turn } }\n");
  assert.deepEqual(twice.map((r: { key: string; ranges: number[][] }) => [r.key, r.ranges]), [[".a", [[1, 1], [3, 3]]], [".b", [[2, 2]]], ["@keyframes spin", [[4, 4]]]]);
});

test("without a CSS entry, a style sheet the fork keeps is auto, rule by rule", () => {
  const items = analyzeCss();
  assert.deepEqual(
    items.map((i) => [i.declaration, i.kind, i.category]),
    [
      ["(module scope)", "changed", "auto"],
      [".html-viewer-frame", "changed", "auto"],
      ["@media (max-width: 600px) › .html-viewer-bar", "changed", "auto"],
      [".page-title", "changed", "auto"],
      [".html-viewer-empty", "added", "auto"],
    ],
  );
});

test('a CSS entry with "*" makes every rule of its file rewritten, with the rule\'s own diff', () => {
  const rewrites = [{ from: CSS_FILE, names: ["*"], to: [VIEWER_TSX], note: "Tailwind: utilities in the TSX." }];
  const items = byName(analyzeCss({ rewrites, forkExists: false }));
  assert.deepEqual(Object.values(items).map((i) => i.category), ["rewritten", "rewritten", "rewritten", "rewritten", "rewritten"]);
  assert.equal(items[".html-viewer-frame"].to, VIEWER_TSX);
  assert.equal(items[".html-viewer-frame"].note, "Tailwind: utilities in the TSX.");
  assert.equal(items[".html-viewer-frame"].diff, ["@@ -5 +5 @@", "-  border: 0;", "+  border: 1px solid var(--border);"].join("\n"));
});

test("a CSS entry by selector or by class prefix covers only those rules; prefixes reach other style sheets", () => {
  const bySelector = byName(analyzeCss({ rewrites: [{ from: CSS_FILE, selectors: [".html-viewer-frame"], to: VIEWER_TSX, note: "n" }] }));
  assert.equal(bySelector[".html-viewer-frame"].category, "rewritten");
  assert.equal(bySelector[".html-viewer-empty"].category, "auto");
  // The entry is about another file: its prefix still finds the rules here (an upstream rule in globals.css, say).
  const byPrefix = byName(analyzeCss({ rewrites: [{ from: "modules/viewers/ui/other.css", prefixes: ["html-viewer-"], to: VIEWER_TSX, note: "n" }] }));
  assert.deepEqual(
    Object.entries(byPrefix).map(([k, i]) => [k, i.category]),
    [["(module scope)", "auto"], [".html-viewer-frame", "rewritten"], ["@media (max-width: 600px) › .html-viewer-bar", "rewritten"], [".page-title", "auto"], [".html-viewer-empty", "rewritten"]],
  );
});

test("a CSS entry by key covers that rule under its at-rules only, not a grouped rule sharing a selector", () => {
  const rewrites = [{ from: CSS_FILE, names: ["@media (max-width: 600px) › .html-viewer-bar", ".page-title"], to: "modules/ui/ui/facade.css", note: "n" }];
  const items = byName(analyzeCss({ rewrites }));
  assert.equal(items["@media (max-width: 600px) › .html-viewer-bar"].category, "rewritten");
  assert.equal(items["@media (max-width: 600px) › .html-viewer-bar"].to, "modules/ui/ui/facade.css");
  assert.equal(items[".page-title"].category, "rewritten");
  assert.equal(items[".html-viewer-frame"].category, "auto");
  // The key names the rule in another sheet only through its own `from`.
  const elsewhere = byName(analyzeCss({ rewrites: [{ ...rewrites[0], from: "app/globals.css" }] }));
  assert.equal(elsewhere[".page-title"].category, "auto");
});

test("the fork deleted the style sheet without a record: its changed rules are gone, removed ones auto", () => {
  const items = analyzeCss({ forkExists: false });
  assert.deepEqual([...new Set(items.map((i) => i.category))], ["gone"]);
  const removed = analyzeCssFile({ file: CSS_FILE, status: "M", forkFile: CSS_FILE, baseRules: cssRulesOf(CSS_TIP), tipRules: cssRulesOf(CSS_BASE), hunks: diffOf(CSS_FILE, CSS_TIP, CSS_BASE), forkExists: false });
  assert.equal(byName(removed)[".html-viewer-empty"].category, "auto");
});

test("a new style sheet is one auto item, unless a rule uses a converted class prefix", () => {
  const added = (rewrites: unknown[]) =>
    analyzeCssFile({ file: "app/new.css", status: "A", forkFile: "app/new.css", tipRules: cssRulesOf(CSS_TIP), hunks: diffOf("app/new.css", "", CSS_TIP), forkExists: false, rewrites });
  assert.deepEqual(added([]).map((i) => [i.declaration, i.category]), [["(new file)", "auto"]]);
  const rewritten = added([{ from: CSS_FILE, prefixes: ["html-viewer-empty"], to: VIEWER_TSX, note: "n" }]).filter((i) => i.category === "rewritten");
  assert.deepEqual(rewritten.map((i) => i.declaration), [".html-viewer-empty"]);
});

// A real upstream change: acb701a7 (content upkeep in the settings dialog's
// layout) rewrote app/content-manager.css. Had the fork converted the content
// manager, every content-manager-* rule it touched is a hand port.
const REAL = "acb701a7daa934c5bef7156a4a1acae963131376";
const hasReal = (() => {
  try {
    execFileSync("git", ["cat-file", "-e", `${REAL}^:app/content-manager.css`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
test("an upstream CSS diff from history (acb701a7, content-manager.css)", { skip: !hasReal && "upstream commit acb701a7 is not in this clone" }, () => {
  const file = "app/content-manager.css";
  const show = (rev: string) => execFileSync("git", ["show", `${rev}:${file}`], { encoding: "utf8" });
  const hunksOf = parseHunks(execFileSync("git", ["diff", "-U0", `${REAL}^`, REAL, "--", file], { encoding: "utf8" })).get(file);
  const rewrites = [{ from: file, prefixes: ["content-manager-"], to: ["modules/documents/ui/content-manager.tsx"], note: "Tailwind: trial." }];
  const items = analyzeCssFile({ file, status: "M", forkFile: file, baseRules: cssRulesOf(show(`${REAL}^`)), tipRules: cssRulesOf(show(REAL)), hunks: hunksOf, forkExists: true, rewrites });
  const by = byName(items);
  assert.equal(by[".content-manager-filters"].category, "rewritten");
  assert.equal(by[".content-manager-filters"].kind, "removed");
  assert.equal(by[".content-manager-archive"].kind, "added");
  assert.equal(by["@media (hover: hover) › .content-manager-title:hover"].category, "rewritten");
  // `.modal.content-manager` has no class with the prefix (it needs the dash): merged as is.
  assert.equal(by[".modal.content-manager:not(.sd-dialog)"].category, "auto");
  assert.ok(items.filter((i) => i.category === "rewritten").length >= 20);
  assert.ok(items.every((i) => i.category === "rewritten" || i.category === "auto"));
});

// Review findings on the CSS classification (2026-12-09).
const cssCase = (base: string, tip: string, extra: Record<string, JsonValue | undefined> = {}) =>
  analyzeCssFile({ file: CSS_FILE, status: "M", forkFile: CSS_FILE, baseRules: cssRulesOf(base), tipRules: cssRulesOf(tip), hunks: diffOf(CSS_FILE, base, tip), forkExists: true, ...extra });

test("shared class tokens flag scoped selectors without matching longer class names", () => {
  const selectors = [".wb-rich .wb-link:hover", ".wb-dark-canvas .wb-tag", ".wb-tags > button", ".wb-link-menu"];
  const items = cssCase("", lines(...selectors.map((s) => s + " { color: red; }")), {
    rewrites: [{ from: "app/whiteboard-board.css", classes: ["wb-link", "wb-tag", "wb-tags"], to: VIEWER_TSX }],
  });
  const by = byName(items);
  assert.deepEqual(selectors.map((s) => by[s].category), ["rewritten", "rewritten", "rewritten", "auto"]);
});

test("a change to an at-rule header only goes to the rules it governs", () => {
  const base = lines("@media (min-width: 600px) {", "  .html-viewer-frame { gap: 0; }", "}", ".page-title { gap: 0; }");
  const tip = lines("@media (min-width: 700px) {", "  .html-viewer-frame { gap: 0; }", "}", ".page-title { gap: 0; }");
  const items = cssCase(base, tip, { rewrites: [{ from: CSS_FILE, selectors: [".html-viewer-frame"], to: VIEWER_TSX, note: "n" }] });
  assert.ok(items.length > 0);
  assert.deepEqual(items.map((i) => [i.declaration, i.category]), [
    ["@media (min-width: 600px) › .html-viewer-frame", "rewritten"],
    ["@media (min-width: 700px) › .html-viewer-frame", "rewritten"],
  ]);
});

test("a rule is matched against the CSS entries in its base and its tip version", () => {
  const base = lines(".wrapper {", "  .converted-child { gap: 0; }", "}");
  const tip = lines(".wrapper {", "  .legacy-child { gap: 0; }", "}");
  const items = cssCase(base, tip, { rewrites: [{ from: "modules/x/ui/x.css", prefixes: ["converted-"], to: VIEWER_TSX, note: "n" }] });
  assert.deepEqual(items.map((i) => [i.declaration, i.category]), [[".wrapper", "rewritten"]]);
});

test("a rule two CSS entries cover lists both destinations", () => {
  const base = lines(".html-viewer-frame, .viewer-state-empty { gap: 0; }");
  const tip = lines(".html-viewer-frame, .viewer-state-empty { gap: 1px; }");
  const rewrites = [
    { from: CSS_FILE, selectors: [".html-viewer-frame"], to: VIEWER_TSX, note: "frame" },
    { from: CSS_FILE, selectors: [".viewer-state-empty"], to: "modules/viewers/ui/viewer-state.tsx", note: "state" },
  ];
  const [item] = cssCase(base, tip, { rewrites });
  assert.equal(item.category, "rewritten");
  assert.equal(item.to, `${VIEWER_TSX}, modules/viewers/ui/viewer-state.tsx`);
  assert.equal(item.note, "frame; state");
});

test("an upstream edit to a rule the fork deleted, with no record, is gone", () => {
  const base = lines(".kept { gap: 0; }", ".dropped { gap: 0; }");
  const tip = lines(".kept { gap: 1px; }", ".dropped { gap: 1px; }", ".fresh { gap: 0; }");
  const items = cssCase(base, tip, { forkRules: cssRulesOf(".kept { gap: 0; }\n") });
  assert.deepEqual(items.map((i) => [i.declaration, i.category]), [[".kept", "auto"], [".dropped", "gone"], [".fresh", "auto"]]);
});

test("class tokens in class attribute selectors, CSS escapes and @scope preludes are read", () => {
  const { classesOf } = cssRulesModule;
  assert.deepEqual(classesOf('[class~="html-viewer-frame"]'), ["html-viewer-frame"]);
  assert.deepEqual(classesOf("[class='a b' i]"), ["a", "b"]);
  assert.deepEqual(classesOf(".\\68 tml-viewer-frame"), ["html-viewer-frame"]);
  assert.deepEqual(classesOf(".\\000068tml-viewer-frame"), ["html-viewer-frame"]);
  assert.deepEqual(classesOf(".sm\\:p-2"), ["sm:p-2"]);
  const [scoped] = cssRulesOf("@scope (.html-viewer-frame) {\n  .child { gap: 0; }\n}\n");
  assert.deepEqual(scoped.classes, ["child", "html-viewer-frame"]);
});

test("each configured split sends a change to the actual declaration, including wrappers and re-exports", async () => {
  const { existsSync, readFileSync } = await import("node:fs");
  const conf = (name: string) => JSON.parse(readFileSync(`.claude/skills/sync-upstream/${name}.json`, "utf8"));
  const redirects: { from: string; to: string; implementation?: string; names: string[]; importers?: string[] }[] = conf("redirects").redirects;
  const rewrites = conf("rewrites").rewrites;
  const targets = new Set(redirects.map((r) => r.implementation ?? r.to));
  const files = parseFiles([...targets].map((file) => ({ file, id: file, text: readFileSync(file, "utf8") })));
  const fork = { names: (file: string) => files.has(file) ? namesIn(files.get(file)) : null };
  const seen = new Set<string>();
  for (const { from, to, implementation = to, names, importers } of redirects) {
    assert.ok(existsSync(to), to);
    for (const importer of importers ?? []) assert.ok(existsSync(importer), importer);
    for (const name of names) {
      const key = `${from}#${name}`;
      assert.ok(!seen.has(key), `duplicate redirect for ${key}`);
      seen.add(key);
      assert.ok(fork.names(implementation)?.has(name), `${key} missing in ${implementation}`);
      // Probe the classifier too. A stale rewrite takes precedence even when
      // the redirect itself points at a file that contains the declaration.
      const decls = [{ key: name, names: [name], ranges: [[1, 1]], nodes: [] }];
      const hunks = [{ oldStart: 1, newStart: 1, oldCount: 1, newCount: 1, text: "@@ -1 +1 @@" }];
      const [hit] = analyzeFile({ file: from, forkFile: from, status: "M", baseDecls: decls, tipDecls: decls, hunks, fork, redirects, rewrites });
      const destinations = hit.to?.split(", ") ?? (hit.category === "auto" ? [from] : []);
      assert.ok(destinations.includes(implementation), `${key} classified as ${hit.category} at ${destinations.join(",")}, expected ${implementation}`);
    }
  }
});

test("sync rejects a misspelled dry run or missing revision before checking the repo", async () => {
  const { spawnSync } = await import("node:child_process");
  for (const args of [["--ref", "HEAD", "--dryrun"], ["--dry-run", "--ref"]]) {
    const result = spawnSync(process.execPath, [".claude/skills/sync-upstream/sync-upstream.mjs", ...args], { encoding: "utf8" });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /usage: sync-upstream/);
  }
});

test("partial CSS edits require review in the retained sheet and every JSX destination", () => {
  const partial = { from: CSS_FILE, selector: ".html-viewer-bar", to: [VIEWER_TSX, "tools.tsx"], properties: ["display", "width"] };
  const items = byName(analyzeCss({ partials: [partial, { ...partial, from: "other.css", selector: ".page-title" }] }));
  const bar = items["@media (max-width: 600px) › .html-viewer-bar"];
  assert.equal(bar.category, "rewritten");
  assert.equal(bar.to, [CSS_FILE, VIEWER_TSX, "tools.tsx"].join(", "));
  assert.match(bar.note ?? "", /display, width/);
  assert.equal(items[".page-title"].category, "auto");
});

test("a removed group keeps partial CSS and full rewrite destinations together", () => {
  const base = lines(".one, .two { gap: 0 }");
  const items = analyzeCss({
    baseRules: cssRulesOf(base), tipRules: [], hunks: diffOf(CSS_FILE, base, ""),
    partials: [{ from: CSS_FILE, selector: ".one", to: [VIEWER_TSX], properties: ["gap"] }],
    rewrites: [{ from: CSS_FILE, selectors: [".two"], to: "two.tsx", note: "Full conversion" }],
  });
  assert.equal(items[0].category, "rewritten");
  assert.equal(items[0].to, ["two.tsx", CSS_FILE, VIEWER_TSX].join(", "));
  assert.match(items[0].note ?? "", /Full conversion.*gap/);
});

test("a file renames.json names has its fork path there, ahead of modules.json", () => {
  const renamed = new Map([["tests/pexels-mock.ts", "tests/pexels.test-utils.ts"], ["lib/odd-mock.ts", "modules/media/odd.ts"]]);
  assert.deepEqual(forkPathOf("tests/pexels-mock.ts", {}, new Set(), renamed), { path: "tests/pexels.test-utils.ts" });
  assert.deepEqual(forkPathOf("lib/odd-mock.ts", { "lib/odd-mock.ts": "ai" }, new Set(), renamed), { path: "modules/media/odd.ts" });
  assert.deepEqual(forkPathOf("tests/other.test.ts", {}, new Set(), renamed), { path: "tests/other.test.ts" });
});

test("the port list's names match the lint rule anti-slop/test-file-names", async () => {
  const { nameKind: rule } = await import("../tools/oxlint/anti-slop/rules/test-file-names.ts");
  const names = [
    "pexels-mock.ts", "image-providers-mock.ts", "x-mocks.ts", "ai.test-utils.ts", "model-fixtures.ts", "migrate-fixture.ts", "office.fixture.ts",
    "fixtures.ts", "a.spec.ts", "a.specs.ts", "a.tests.ts", "a.test.ts", "helpers.ts", "x.helper.ts", "x_stub.mjs", "harness.js", "fake-redis.ts",
    "test-helpers.ts", "x.testutils.tsx", "mock-data.json", "x.mock.cts",
  ];
  for (const name of names) for (const inTests of [true, false]) assert.equal(nameKind(name, inTests), rule(name, inTests), `${name} (in a test folder: ${inTests})`);
  assert.equal(misnamed("tests/visual/screens.spec.ts", 'import { test } from "@playwright/test";\n'), undefined);
  assert.equal(misnamed("tests/unit.spec.ts", 'import { test } from "node:test";\n'), "test");
  // A relative import alone is no Playwright fixture: `test` must come from it.
  assert.equal(misnamed("tests/photo.spec.ts", 'import test from "node:test";\nimport { photo } from "./photo";\n'), "test");
  assert.equal(misnamed("tests/browser/photo.spec.ts", 'import { test, expect } from "./fixtures";\n'), undefined);
  // Tests registered by a helper: still a Playwright spec, not a file to rename.
  assert.equal(misnamed("tests/browser/loss.spec.ts", 'import { expect, type Page } from "@playwright/test";\nimport { lossTests } from "./loss";\n'), undefined);
  assert.equal(misnamed("tests/loss.spec.ts", 'import { expect } from "@playwright/test";\nimport test from "node:test";\n'), "test");
  assert.equal(misnamed("lib/server-mock.ts", ""), undefined);
});

test("upstream's edit of a renamed file goes to its fork path; a new misnamed helper is unmapped until it is renamed", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = mkdtempSync(path.join(tmpdir(), "port-list-renames-"));
  const write = (files: Record<string, string>) => {
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(path.join(dir, path.dirname(f)), { recursive: true });
      writeFileSync(path.join(dir, f), text);
    }
  };
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" }).trim();
  try {
    const conf = ".claude/skills/sync-upstream";
    write({
      [`${conf}/modules.json`]: "{}",
      [`${conf}/redirects.json`]: '{ "redirects": [] }',
      [`${conf}/rewrites.json`]: '{ "rewrites": [] }',
      [`${conf}/css-partials.json`]: "[]",
      [`${conf}/renames.json`]: JSON.stringify({ renames: [{ from: "tests/pexels-mock.ts", to: "tests/pexels.test-utils.ts", note: "anti-slop/test-file-names" }] }),
      "tests/pexels-mock.ts": "export const pexelsMock = () => 1;\n",
    });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    write({
      "tests/pexels-mock.ts": "export const pexelsMock = () => 2;\n",
      "tests/image-providers-mock.ts": 'import { pexelsMock } from "./pexels-mock";\nexport const providersMock = pexelsMock;\n',
      "tests/image-library-providers.test.ts": 'import { providersMock } from "./image-providers-mock";\nexport const p = providersMock;\n',
    });
    git("add", "-A");
    git("commit", "-qm", "tip");
    const tip = git("rev-parse", "HEAD");
    // The fork at HEAD has the renamed file.
    write({ "tests/pexels.test-utils.ts": "export const pexelsMock = () => 1;\n" });
    const report = portList({ from: base, to: tip, repo: dir });
    const of = (file: string) => report.items.filter((i: { file: string }) => i.file === file);
    assert.deepEqual(of("tests/pexels-mock.ts").map((i: Item & { forkFile: string }) => [i.category, i.forkFile]), [["auto", "tests/pexels.test-utils.ts"]]);
    assert.deepEqual(of("tests/image-providers-mock.ts").map((i: Item) => [i.category, i.note]), [
      ["unmapped", "rename needed: add it to renames.json (anti-slop/test-file-names: Name test helpers, harnesses and mocks <subject>.test-utils.ts.)"],
    ]);
    assert.deepEqual(of("tests/image-library-providers.test.ts").map((i: Item) => i.category), ["auto"]);
    assert.match(render(report), /## unmapped[\s\S]*`tests\/image-providers-mock\.ts` \(A\): rename needed: add it to renames\.json/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a docs page listed in rewrites.json is rewritten with its whole diff; an unlisted one stays other", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = mkdtempSync(path.join(tmpdir(), "port-list-docs-"));
  const write = (files: Record<string, string>) => {
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(path.join(dir, path.dirname(f)), { recursive: true });
      writeFileSync(path.join(dir, f), text);
    }
  };
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" }).trim();
  try {
    const conf = ".claude/skills/sync-upstream";
    const page = "docs/content/docs/languages.md";
    write({
      [`${conf}/modules.json`]: "{}",
      [`${conf}/redirects.json`]: '{ "redirects": [] }',
      [`${conf}/rewrites.json`]: JSON.stringify({ rewrites: [{ from: page, names: ["(module scope)"], to: [page], note: "The fork offers Japanese and English." }] }),
      [`${conf}/css-partials.json`]: "[]",
      [page]: lines("# Languages", "", "German and English."),
      "docs/content/docs/journal.md": lines("# Journal"),
    });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    write({ [page]: lines("# Languages", "", "German, English and Hindi."), "docs/content/docs/journal.md": lines("# Journal", "", "Days.") });
    git("add", "-A");
    git("commit", "-qm", "tip");
    const tip = git("rev-parse", "HEAD");
    const report = portList({ from: base, to: tip, repo: dir });
    const of = (file: string) => report.items.filter((i: { file: string }) => i.file === file);
    assert.deepEqual(of(page).map((i: Item) => [i.category, i.declaration, i.kind, i.to, i.note]), [["rewritten", "(module scope)", "changed", page, "The fork offers Japanese and English."]]);
    assert.match(of(page)[0]?.diff ?? "", /\+German, English and Hindi\./);
    assert.deepEqual(of("docs/content/docs/journal.md").map((i: Item) => i.category), ["other"]);
    assert.match(render(report), /## rewritten[\s\S]*`\(module scope\)` \(changed\) in `docs\/content\/docs\/languages\.md`/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const APP_BASE = lines(
  "export default function App() {",
  '  const [title, setTitle] = useState("");',
  '  const [query, setQuery] = useState("");',
  "  useEffect(() => saveTitle(title), [title]);",
  "  const results = useSearch(query);",
  "  return (",
  "    <div>",
  "      <Header title={title} onTitle={setTitle} />",
  "      <SearchBox query={query} onQuery={setQuery} />",
  "      <ResultList results={results} />",
  "    </div>",
  "  );",
  "}",
);
const APP_FORK = lines(
  'import { useSearchState } from "./use-search";',
  "export default function App() {",
  "  const { title, setTitle } = useTitle();",
  "  const { query, setQuery, results } = useSearchState();",
  "  return (",
  "    <div>",
  "      <Header title={title} onTitle={setTitle} />",
  "      <SearchBox query={query} onQuery={setQuery} />",
  "      <ResultList results={results} />",
  "    </div>",
  "  );",
  "}",
);
const SEARCH_FORK = lines(
  'import { useState } from "react";',
  "export function useSearchState() {",
  '  const [query, setQuery] = useState("");',
  "  const results = useSearch(query);",
  "  return { query, setQuery, results };",
  "}",
);
const SPLIT = [{ file: "app.tsx", text: APP_FORK }, { file: "use-search.ts", text: SEARCH_FORK }];

test("a hunk whose old lines moved to another file is located there, not where its context went", () => {
  const diff = ["@@ -5 +5 @@ export default function App() {", "-  const results = useSearch(query);", "+  const results = useSearch(query, { limit: 20 });"].join("\n");
  assert.deepEqual(locateHunks(diff, APP_BASE, SPLIT), [{ hunk: "-5 +5", at: [{ file: "use-search.ts", line: 4 }], in: "destinations" }]);
});

test("a pure addition is located by its context lines, at the line it goes before", () => {
  const diff = ["@@ -10,0 +11 @@ export default function App() {", "+      <Footer />"].join("\n");
  assert.deepEqual(locateHunks(diff, APP_BASE, SPLIT), [{ hunk: "-10,0 +11", at: [{ file: "app.tsx", line: 10 }], in: "destinations" }]);
});

test("the same context in two files gives both places", () => {
  const diff = ["@@ -10,0 +11 @@ export default function App() {", "+      <Footer />"].join("\n");
  const twice = [...SPLIT, { file: "phone-app.tsx", text: `// The phone's copy.\n${APP_FORK}` }];
  assert.deepEqual(locateHunks(diff, APP_BASE, twice)[0].at, [{ file: "app.tsx", line: 10 }, { file: "phone-app.tsx", line: 11 }]);
});

test("a hunk found nowhere is reported not found; one outside the destinations is found in the fallback", () => {
  const base = lines("function legacyExport(rows: string[]) {", '  return rows.map((row) => row.toUpperCase()).join(";");', "}");
  const diff = ["@@ -2 +2 @@ function legacyExport(rows: string[]) {", '-  return rows.map((row) => row.toUpperCase()).join(";");', '+  return rows.join(";");'].join("\n");
  assert.deepEqual(locateHunks(diff, base, SPLIT), [{ hunk: "-2 +2", at: [], in: null }]);
  const elsewhere = [{ file: "export.ts", text: `// Exports.\n${base}` }];
  assert.deepEqual(locateHunks(diff, base, SPLIT, () => elsewhere), [{ hunk: "-2 +2", at: [{ file: "export.ts", line: 3 }], in: "fallback" }]);
});

test("the port list locates each hunk of a rewritten declaration with several destinations", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = mkdtempSync(path.join(tmpdir(), "port-list-locate-"));
  const write = (files: Record<string, string>) => {
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(path.join(dir, path.dirname(f)), { recursive: true });
      writeFileSync(path.join(dir, f), text);
    }
  };
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" }).trim();
  try {
    const conf = ".claude/skills/sync-upstream";
    const rewrites = [{ from: "src/app.tsx", names: ["App"], to: ["src/app.tsx", "src/use-search.ts"], note: "split into hooks." }];
    write({
      [`${conf}/modules.json`]: "{}",
      [`${conf}/redirects.json`]: '{ "redirects": [] }',
      [`${conf}/rewrites.json`]: JSON.stringify({ rewrites }),
      [`${conf}/css-partials.json`]: "[]",
      "src/app.tsx": APP_BASE,
    });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    write({ "src/app.tsx": APP_BASE.replace("useSearch(query);", "useSearch(query, { limit: 20 });").replace("<ResultList results={results} />\n", "<ResultList results={results} />\n      <Footer />\n") });
    git("add", "-A");
    git("commit", "-qm", "tip");
    const tip = git("rev-parse", "HEAD");
    write({ "src/app.tsx": APP_FORK, "src/use-search.ts": SEARCH_FORK });
    const report = portList({ from: base, to: tip, repo: dir });
    const [app] = report.items.filter((i: Item) => i.declaration === "App");
    assert.equal(app.category, "rewritten");
    assert.deepEqual(app.at, [
      { hunk: "-5 +5", at: [{ file: "src/use-search.ts", line: 4 }], in: "destinations" },
      { hunk: "-10,0 +11", at: [{ file: "src/app.tsx", line: 10 }], in: "destinations" },
    ]);
    assert.match(render(report), /→ fork `src\/app\.tsx, src\/use-search\.ts`\n {2}note: split into hooks\.\n {2}at: -5 \+5 → `src\/use-search\.ts:4`\n {2}at: -10,0 \+11 → `src\/app\.tsx:10`\n {2}```diff/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Upstream components that use a class the fork converted to Tailwind (converted-class): the
// merge is clean and the style is lost, as in Settings → Sharing (#1232).
const { analyzeClassUses, classUsesOf, convertedClassMatcher, definedClasses, subjectClass } = await import("../.claude/skills/sync-upstream/port-list.mjs");
type ClassItem = { category: string; file: string; forkFile: string; token: string; lines: number[]; from: string; to: string; how: string; edited: boolean };
const CONVERTED = {
  rewrites: [
    { from: "modules/chat/ui/chat.css", names: [".cs-webhook", ".cs-webhook:hover", ".cs-name .input", ".button.primary", "@media (max-width: 600px) › .cs-row"], to: ["modules/chat/ui/channel-settings.tsx"], note: "Tailwind: chat." },
    { from: "app/globals.css", names: [".button"], classes: ["wb-link"], to: ["modules/whiteboards/ui/links.tsx"], note: "Tailwind: links." },
    { from: CSS_FILE, prefixes: ["html-viewer-"], to: [VIEWER_TSX], note: "Tailwind: viewer." },
    { from: "modules/notes/ui/notes.css", names: ["*"], to: ["modules/notes/ui/notes.tsx"], note: "Tailwind: notes." },
  ],
  partials: [{ from: "app/globals.css", selector: ".admin-search", to: ["modules/settings/ui/admin/users.tsx"], properties: ["display", "gap"] }],
  sheetRules: new Map([["modules/notes/ui/notes.css", cssRulesOf(".note-card { padding: 4px; }\n.notes .note-title { color: red; }\n")]]),
  // The fork still ships `.button` and `.admin-search` (the partial's kept rule); `.cs-row` only on phones.
  defined: definedClasses(cssRulesOf(".button { color: red; }\n.admin-search { width: 300px; }\n@media (max-width: 600px) { .cs-row { gap: 0; } }\n@layer base { .cs-layered { gap: 0; } }\n")),
};
const COMPONENT = lines(
  'import { cn } from "@/modules/ui/cn";',
  "export function Sharing({ on, wide }: { on: boolean; wide: boolean }) {",
  "  return (",
  '    <div className="flex px-2 gap-2 admin-search">',
  '      <button type="button" className={`cs-webhook${on ? " on" : ""}`} />',
  '      <span className={cn("html-viewer-bar", wide && "wb-link", "button primary input")} />',
  '      <p className="note-card note-title cs-row cs-layered">x</p>',
  '      <i labelClassName="cs-webhook" title="admin-search" />',
  "    </div>",
  "  );",
  "}",
);
const classItems = (status: string, text: string, hunks: unknown[] = []): ClassItem[] =>
  analyzeClassUses({ file: "components/settings/user/sharing.tsx", status, forkFile: "modules/settings/ui/user/sharing.tsx", uses: classUsesOf([{ id: "c", file: "x.tsx", text }]).get("c"), hunks, match: convertedClassMatcher(CONVERTED) });

test("the class a selector styles on its own: one class in one compound, no element or combinator", () => {
  assert.equal(subjectClass(".a"), "a");
  assert.equal(subjectClass(".a:hover::before"), "a");
  assert.equal(subjectClass(".a:not(.b)"), "a");
  assert.equal(subjectClass(".a[open]"), "a");
  assert.equal(subjectClass(".b .a"), null);
  assert.equal(subjectClass(".b > .a"), null);
  assert.equal(subjectClass(".a.on"), null);
  assert.equal(subjectClass("button.on"), null);
  // A bare rule styles it, also in a layer; one only under @media does not.
  assert.deepEqual([...CONVERTED.defined].sort(), ["admin-search", "button", "cs-layered"]);
});

test("a new upstream component: converted classes are reported; Tailwind utilities, classes the fork still styles and scoped ones are not", () => {
  const items = classItems("A", COMPONENT);
  assert.deepEqual(
    items.map((i) => [i.token, i.lines, i.from, i.how]),
    [
      // a partial: the rule stays in app/globals.css, but some of its properties moved to users.tsx
      ["admin-search", [4], "app/globals.css", "partial"],
      // a removed rule key, also inside a template literal and in a `…ClassName` prop
      ["cs-webhook", [5, 8], "modules/chat/ui/chat.css", "rule"],
      ["html-viewer-bar", [6], CSS_FILE, "prefix html-viewer-"],
      ["wb-link", [6], "app/globals.css", "class"],
      // a sheet converted whole, read from its upstream version
      ["note-card", [7], "modules/notes/ui/notes.css", "sheet"],
      // its bare rule went; the phone-only one left does not style it
      ["cs-row", [7], "modules/chat/ui/chat.css", "rule"],
    ],
  );
  assert.equal(items[0]?.to, "modules/settings/ui/admin/users.tsx");
  // Not reported: flex, px-2, gap-2 (utilities); on (only `.x.on`); button (the fork keeps `.button`);
  // primary (`.button.primary`); input (`.cs-name .input`); note-title (`.notes .note-title`);
  // cs-layered (defined in a layer); title="admin-search" (not a class attribute).
  for (const token of ["flex", "px-2", "on", "button", "primary", "input", "note-title", "cs-layered"]) assert.ok(!items.some((i) => i.token === token), token);
});

test("a changed upstream component: only classes on added or changed lines, marked when upstream's old line had them", () => {
  const base = COMPONENT.replace('className="flex px-2 gap-2 admin-search"', 'className="admin-search"').replace(' labelClassName="cs-webhook"', "");
  const items = classItems("M", COMPONENT, diffOf("components/settings/user/sharing.tsx", base, COMPONENT));
  assert.deepEqual(items.map((i) => [i.token, i.lines, i.edited]), [
    ["admin-search", [4], true],
    ["cs-webhook", [8], false],
  ]);
  const report = { from: "a".repeat(40), to: "b".repeat(40), commits: 1, counts: { "converted-class": items.length }, items };
  assert.match(render(report), /## converted-class\n\n.*\n\n- `components\/settings\/user\/sharing\.tsx` → `modules\/settings\/ui\/user\/sharing\.tsx`: `admin-search` \(line 4; `app\/globals\.css` → `modules\/settings\/ui\/admin\/users\.tsx`; partial; also on upstream's old line\)/);
});

test("class strings: each line of a multi-line one counts alone, a condition is not a class, character references are decoded", () => {
  const multi = (last: string) => lines("export const A = () => (", '  <div className="admin-search', `    ${last}" />`, ");");
  // Only the second line changed: the converted class on the first is not reported.
  assert.deepEqual(classItems("M", multi("wide"), diffOf("components/a.tsx", multi("small"), multi("wide"))), []);
  // The condition's value never reaches the element; its two results do.
  const conditional = lines("export const B = ({ mode }: { mode: string }) => (", '  <div className={mode === "admin-search" ? "wide" : "cs-webhook"} />', ");");
  assert.deepEqual(classItems("A", conditional).map((i) => i.token), ["cs-webhook"]);
  // An encoded space separates two classes at run time.
  const encoded = lines("export const C = () => (", '  <div className="admin-search&#32;wide" />', ");");
  assert.deepEqual(classItems("A", encoded).map((i) => i.token), ["admin-search"]);
});

test("class strings: references only in JSX attribute values, ASCII whitespace only, escapes keep the line, a bad reference does not throw", () => {
  const one = (value: string) => classItems("A", lines("export const D = () => (", `  <div className=${value} />`, ");"));
  // A JavaScript string keeps "&#32;" as text, so no class "admin-search" is set.
  assert.deepEqual(one('{"wide&#32;admin-search"}').map((i) => i.token), []);
  // U+00A0 is not a class separator: "wide admin-search" is one class.
  assert.deepEqual(one('"wide&#160;admin-search"').map((i) => i.token), []);
  // Beyond U+10FFFF: left as it is, no RangeError.
  assert.deepEqual(one('"&#1114112; admin-search"').map((i) => [i.token, i.lines]), [["admin-search", [2]]]);
  // An escaped or encoded newline stays on its physical line, so a change there is seen.
  const escaped = (cls: string) => lines("export const E = () => (", `  <div className={"wide\\n${cls}"} />`, ");");
  assert.deepEqual(classItems("M", escaped("admin-search"), diffOf("components/e.tsx", escaped("small"), escaped("admin-search"))).map((i) => [i.token, i.lines]), [["admin-search", [2]]]);
  const newline = (cls: string) => lines("export const F = () => (", `  <div className="wide&#10;${cls}" />`, ");");
  assert.deepEqual(classItems("M", newline("admin-search"), diffOf("components/f.tsx", newline("small"), newline("admin-search"))).map((i) => [i.token, i.lines]), [["admin-search", [2]]]);
  // An encoded class on upstream's old line counts as already there.
  const old = (rest: string) => lines("export const G = () => (", `  <div className="admin&#45;search ${rest}" />`, ");");
  assert.deepEqual(classItems("M", old("new"), diffOf("components/g.tsx", old("old"), old("new"))).map((i) => [i.token, i.edited]), [["admin-search", true]]);
});

test("the port list reports converted classes of a range against the fork's style sheets, in the counts and the JSON", async () => {
  const { mkdirSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "port-list-classes-"));
  const write = (files: Record<string, string>) => {
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      writeFileSync(join(dir, f), text);
    }
  };
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, encoding: "utf8" }).trim();
  try {
    const conf = ".claude/skills/sync-upstream";
    write({
      [`${conf}/modules.json`]: JSON.stringify({ "components/notes.tsx": "notes", "components/sharing.tsx": "settings", "app/notes.css": "notes" }),
      [`${conf}/redirects.json`]: '{ "redirects": [] }',
      [`${conf}/rewrites.json`]: JSON.stringify({ rewrites: [{ from: "modules/notes/ui/notes.css", names: ["*"], to: ["modules/notes/ui/notes.tsx"], note: "Tailwind: notes." }] }),
      [`${conf}/css-partials.json`]: JSON.stringify([{ from: "app/globals.css", selector: ".admin-search", to: ["modules/settings/ui/users.tsx"], properties: ["gap"] }]),
      "app/notes.css": ".note-card { padding: 4px; }\n.note-kept { padding: 2px; }\n",
      "components/notes.tsx": 'export const Notes = () => <div className="note-card" />;\n',
    });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    write({
      "components/notes.tsx": lines("export const Notes = () => (", '  <div className="note-card">', '    <span className="note-kept admin-search flex" />', "  </div>", ");"),
      "components/sharing.tsx": 'export const S = () => <p className="admin-search" />;\n',
    });
    git("add", "-A");
    git("commit", "-qm", "tip");
    const tip = git("rev-parse", "HEAD");
    // The fork at HEAD: notes.css converted whole and deleted, `.note-kept` styled in a sheet of its own.
    write({ "modules/notes/ui/kept.css": ".note-kept { padding: 2px; }\n", "app/globals.css": ".admin-search { width: 300px; }\n" });
    git("add", "modules/notes/ui/kept.css", "app/globals.css");
    git("rm", "-q", "app/notes.css");
    const report = portList({ from: base, to: tip, repo: dir });
    const found = report.items.filter((i: { category: string }) => i.category === "converted-class").map((i: ClassItem) => [i.file, i.forkFile, i.token, i.how]);
    assert.deepEqual(found, [
      ["components/notes.tsx", "modules/notes/ui/notes.tsx", "note-card", "sheet"],
      ["components/notes.tsx", "modules/notes/ui/notes.tsx", "admin-search", "partial"],
      ["components/sharing.tsx", "modules/settings/ui/sharing.tsx", "admin-search", "partial"],
    ]);
    assert.equal(report.counts["converted-class"], 3);
    assert.match(render(report), /· converted-class 3 ·/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The case that showed the gap: Settings → Sharing (#1232) in the sync 1a492f9f..ae7c54eb used the
// classes whose layout the fork had moved into users.tsx (css-partials.json).
const SHARING_RANGE = ["1a492f9fa5183cb575073e2785d87567ef49884c", "ae7c54ebe2b019cee93442fa6b37c92764fd5c27"];
const hasSharing = (() => {
  try {
    for (const rev of SHARING_RANGE) execFileSync("git", ["cat-file", "-e", `${rev}^{commit}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
test("the sync 1a492f9f..ae7c54eb reports the converted classes of Settings → Sharing", { skip: !hasSharing && "upstream commits 1a492f9f..ae7c54eb are not in this clone" }, () => {
  const report = portList({ from: SHARING_RANGE[0], to: SHARING_RANGE[1] });
  const sharing = report.items.filter((i: ClassItem) => i.category === "converted-class" && i.file === "components/settings/user/sharing.tsx");
  assert.deepEqual(sharing.map((i: ClassItem) => [i.forkFile, i.token, i.from, i.how]), [
    ["modules/settings/ui/user/sharing.tsx", "admin-user-filter", "app/globals.css", "partial"],
    ["modules/settings/ui/user/sharing.tsx", "admin-search", "app/globals.css", "partial"],
    ["modules/settings/ui/user/sharing.tsx", "admin-user-filters", "app/globals.css", "partial"],
  ]);
  assert.ok(sharing.every((i: ClassItem) => i.to.includes("modules/settings/ui/admin/users.tsx")));
});
