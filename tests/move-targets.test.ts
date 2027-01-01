// The destinations of "Verschieben" (#929, lib/move-targets.ts): the tree,
// the search with its ranking and marks, and "Zuletzt benutzt".
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addRecent,
  markMatches,
  moveTargets,
  parseRecent,
  parseTargetValue,
  readRecent,
  recentKey,
  recentTargets,
  rememberMoveTarget,
  searchMoveTargets,
  withDescendants,
  type MoveTarget,
} from "../lib/move-targets";

const space = (id: string, name: string, parent_id: string | null = null, deleted_at: string | null = null) => ({ id, name, parent_id, deleted_at });
let position = 0;
const page = (id: string, title: string, space_id: string, parent_id: string | null = null, extra: Record<string, unknown> = {}) => ({
  id,
  title,
  space_id,
  parent_id,
  kind: "document",
  position: position++,
  deleted_at: null,
  ...extra,
});

const spaces = [space("s1", "Team"), space("s2", "Projekte"), space("s3", "Kunden", "s2"), space("gone", "Alt", null, "2026-01-01")];
const pages = [
  page("p1", "Handbuch", "s1"),
  page("p2", "Über uns", "s1", "p1"),
  page("p3", "", "s1", "p1"),
  page("j", "Journal", "s1", null, { kind: "journal" }),
  page("day", "5. Dezember", "s1", "j", { journal_date: "2026-12-05" }),
  page("note", "Notiz am Tag", "s1", "day"),
  page("db", "Anforderungen", "s2", null, { kind: "database" }),
  page("under", "Schnittstelle Notizen", "s2", "db", { parent_row_id: "r1" }),
  page("loose", "Lose Seite", "s2", "db"),
  page("c1", "Café Müller", "s3"),
  page("trash", "Papierkorb", "s1", null, { deleted_at: "2026-01-01" }),
];

const tree = (extra: Partial<Parameters<typeof moveTargets>[0]> = {}) => moveTargets({ spaces, pages, untitled: "Ohne Titel", ...extra });
const show = (list: MoveTarget[]) => list.map((o) => `${"  ".repeat(o.level)}${o.value} ${o.label}`);

test("a page brings its own icon, or its kind's", () => {
  const icon = (extra: Partial<(typeof pages)[number]> & { icon?: string }) => moveTargets({ spaces, pages: [page("x", "Seite", "s1", null, extra)], untitled: "Ohne Titel" })[1].icon;
  assert.equal(icon({ icon: "🚀" }), "🚀");
  assert.equal(icon({ icon: "icon:lucide:rocket" }), "icon:lucide:rocket");
  assert.equal(icon({ kind: "whiteboard", icon: "file" }), "whiteboard");
  assert.equal(icon({ kind: "database" }), "table");
  assert.equal(icon({}), "file");
  // A space keeps the picker's own symbol.
  assert.equal(tree()[0].icon, undefined);
});

test("the tree: spaces with their pages, sub-spaces nested, days left out", () => {
  assert.deepEqual(show(tree()), [
    "space:s1 Team",
    "  page:p1 Handbuch",
    "    page:p2 Über uns",
    "    page:p3 Ohne Titel",
    "  page:j Journal",
    // The day is no destination; its sub-page stays, in its place.
    "    page:note Notiz am Tag",
    "space:s2 Projekte",
    "  page:db Anforderungen",
    "    page:under Schnittstelle Notizen",
    "    page:loose Lose Seite",
    "  space:s3 Kunden",
    "    page:c1 Café Müller",
  ]);
  const byValue = new Map(tree().map((o) => [o.value, o]));
  assert.deepEqual(byValue.get("page:p2")?.path, ["Team", "Handbuch"]);
  assert.deepEqual(byValue.get("page:note")?.path, ["Team", "Journal", "5. Dezember"]);
  assert.deepEqual(byValue.get("space:s3")?.path, ["Projekte"]);
  assert.deepEqual(byValue.get("page:c1")?.path, ["Projekte", "Kunden"]);
  assert.equal(byValue.get("page:db")?.kind, "database");
  assert.equal(byValue.get("space:s1")?.kind, "space");
});

test("the page itself and everything below it are no destinations", () => {
  const exclude = withDescendants(pages, ["p1"]);
  assert.deepEqual([...exclude].sort(), ["p1", "p2", "p3"]);
  assert.ok(!tree({ exclude }).some((o) => ["page:p1", "page:p2", "page:p3"].includes(o.value)));
});

test("records follow their database, with the pages below them (bulk move)", () => {
  const records = new Map([["db", [{ rowId: "r1", title: "U3a" }, { rowId: "r2", title: "" }]]]);
  assert.deepEqual(show(tree({ records })).slice(7, 12), [
    "  page:db Anforderungen",
    "    page:loose Lose Seite",
    "    record:db:r1 U3a",
    "      page:under Schnittstelle Notizen",
    "    record:db:r2 Ohne Titel",
  ]);
});

test("search: every word, case and accents aside, title before path", () => {
  const all = tree();
  const values = (q: string) => searchMoveTargets(all, q).results.map((o) => o.value);
  assert.deepEqual(values("cafe muller"), ["page:c1"]);
  assert.deepEqual(values("  CAFÉ  "), ["page:c1"]);
  assert.deepEqual(values("uber"), ["page:p2"]);
  // "Handbuch" is the title of p1 and in the path of p2/p3: p1 first.
  assert.deepEqual(values("handbuch"), ["page:p1", "page:p2", "page:p3"]);
  // One word in the path, one in the title.
  assert.deepEqual(values("kunden cafe"), ["page:c1"]);
  assert.deepEqual(values("handbuch zzz"), []);
  assert.deepEqual(values(""), []);
});

test("search ranking: the exact title, then its start, then word starts, then anywhere", () => {
  const o = (value: string, label: string, path: string[] = []): MoveTarget => ({ value, label, path, level: 0, kind: "page" });
  const list = [o("a", "Meine Notizen"), o("b", "Notizbuch"), o("c", "Zettel", ["Notizen"]), o("d", "Notizen"), o("e", "Kurznotizen")];
  assert.deepEqual(searchMoveTargets(list, "notizen").results.map((x) => x.value), ["d", "a", "e", "c"]);
  assert.deepEqual(searchMoveTargets(list, "notiz").results.map((x) => x.value), ["b", "d", "a", "e", "c"]);
  // Disabled destinations are not offered.
  assert.deepEqual(searchMoveTargets([{ ...o("x", "Notiz"), disabled: true }], "notiz").results, []);
  // A limit, with the rest counted.
  const many = Array.from({ length: 5 }, (_, i) => o(`m${i}`, `Seite ${i}`));
  assert.deepEqual(searchMoveTargets(many, "seite", 3).more, 2);
});

test("marks: the found words in the original text, accents kept", () => {
  assert.deepEqual(markMatches("Über uns", ["uber"]), [
    { text: "Über", hit: true },
    { text: " uns", hit: false },
  ]);
  assert.deepEqual(markMatches("Café Müller", ["mul", "caf"]), [
    { text: "Caf", hit: true },
    { text: "é ", hit: false },
    { text: "Mül", hit: true },
    { text: "ler", hit: false },
  ]);
  // Text that looks like markup stays text.
  assert.deepEqual(markMatches("<b>x</b>", ["b"]).map((p) => p.text).join(""), "<b>x</b>");
  assert.deepEqual(markMatches("Notiz", []), [{ text: "Notiz", hit: false }]);
});

test("recently used: newest first, at most five, per workspace, only what is still there", () => {
  assert.deepEqual(addRecent(["a", "b"], "b"), ["b", "a"]);
  assert.deepEqual(addRecent(["a", "b", "c", "d", "e"], "f"), ["f", "a", "b", "c", "d"]);
  assert.deepEqual(parseRecent('["a", 3, "a", "", "b"]'), ["a", "b"]);
  assert.deepEqual(parseRecent("{"), []);
  assert.deepEqual(parseRecent(null), []);
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  rememberMoveTarget("w1", "page:p2", store);
  rememberMoveTarget("w1", "space:s2", store);
  rememberMoveTarget("w2", "page:c1", store);
  assert.deepEqual(readRecent("w1", store), ["space:s2", "page:p2"]);
  assert.deepEqual(JSON.parse(data.get(recentKey("w2"))!), ["page:c1"]);
  // Gone or disabled destinations are skipped.
  const options = tree({ exclude: withDescendants(pages, ["p2"]) });
  assert.deepEqual(recentTargets(["page:p2", "page:gone", "space:s2", "page:c1"], options).map((o) => o.value), ["space:s2", "page:c1"]);
  assert.deepEqual(recentTargets(["page:c1"], options.map((o) => ({ ...o, disabled: true }))), []);
  // Blocked storage is no error.
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(readRecent("w1", blocked), []);
  assert.doesNotThrow(() => rememberMoveTarget("w1", "page:p1", blocked));
  assert.doesNotThrow(() => rememberMoveTarget("w1", "page:p1", undefined));
});

test("values split", () => {
  assert.deepEqual(parseTargetValue("space:s1"), { kind: "space", id: "s1" });
  assert.deepEqual(parseTargetValue("page:p1"), { kind: "page", id: "p1" });
  assert.deepEqual(parseTargetValue("record:db:r1"), { kind: "record", id: "db", rowId: "r1" });
  assert.equal(parseTargetValue("record:db"), null);
  assert.equal(parseTargetValue(""), null);
});
