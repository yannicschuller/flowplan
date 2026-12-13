// The document list's pages (#1010, modules/app-shell/document-list.ts): the levels of
// the tree, filtered and sorted.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  docListIndex,
  docListPrefsOf,
  DOCLIST_DEFAULT_PREFS,
  filterEntries,
  hasListedChildren,
  parsePlace,
  placeEntries,
  placeKey,
  shownPlace,
  sortEntries,
  type DocListPage,
} from "../modules/app-shell/document-list";

const S = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
let n = 0;
const page = (title: string, extra: Partial<DocListPage> = {}): DocListPage => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  space_id: S,
  parent_id: null,
  title,
  kind: "document",
  position: n,
  updated_at: "2026-12-01 10:00:00",
  ...extra,
});
const coding = page("Coding", { updated_at: "2026-12-05 10:00:00" });
const js = page("JavaScript", { parent_id: coding.id, updated_at: "2026-12-08 09:00:00" });
const closures = page("Closures", { parent_id: js.id, updated_at: "2026-12-02 09:00:00" });
const rust = page("Rust", { parent_id: coding.id, updated_at: "2026-11-20 09:00:00" });
const db = page("Snippets", { parent_id: coding.id, kind: "database", updated_at: "2026-12-09 08:00:00" });
const underRecord = page("Record note", { parent_id: db.id, parent_row_id: "r1" });
const archived = page("Old", { parent_id: coding.id, archived_at: "2026-10-01 00:00:00" });
const trashed = page("Gone", { parent_id: coding.id, deleted_at: "2026-10-01 00:00:00" });
const journal = page("Journal", { kind: "journal" });
const day = page("2026-12-09", { parent_id: journal.id, journal_date: "2026-12-09" });
const draft = page("Draft", { template_draft: "t1" });
const orphan = page("Orphan", { parent_id: "99999999-9999-4999-8999-999999999999" });
const other = page("Elsewhere", { space_id: S2 });
const pages = [coding, js, closures, rust, db, underRecord, archived, trashed, journal, day, draft, orphan, other];
const index = docListIndex(pages);
const titles = (list: { page: DocListPage }[]) => list.map((e) => e.page.title);

test("a space lists its top-level pages, as the tree does", () => {
  assert.deepEqual(titles(placeEntries(index, { kind: "space", id: S }, false)), ["Coding", "Journal", "Orphan"]);
  assert.deepEqual(titles(placeEntries(index, { kind: "space", id: S2 }, false)), ["Elsewhere"]);
});

test("a page lists its sub-pages: no archived, trashed or record pages", () => {
  assert.deepEqual(titles(placeEntries(index, { kind: "page", id: coding.id }, false)), ["JavaScript", "Rust", "Snippets"]);
  assert.ok(hasListedChildren(index, coding.id));
  assert.ok(!hasListedChildren(index, rust.id));
  // A database's records' pages and a journal's days are not its sub-pages here.
  assert.ok(!hasListedChildren(index, db.id));
  assert.ok(!hasListedChildren(index, journal.id));
});

test("with sub-pages: every page below, with the titles above it", () => {
  const deep = placeEntries(index, { kind: "page", id: coding.id }, true);
  assert.deepEqual(titles(deep), ["JavaScript", "Closures", "Rust", "Snippets"]);
  assert.deepEqual(deep[1].path, ["JavaScript"]);
  assert.deepEqual(deep[0].path, []);
});

test("the filter looks at title and preview, every word, ignoring case and accents", () => {
  const deep = placeEntries(index, { kind: "page", id: coding.id }, true);
  const previews = { [closures.id]: "Funktionen über Scopes" };
  const preview = (id: string) => previews[id];
  assert.deepEqual(titles(filterEntries(deep, "java", preview)), ["JavaScript"]);
  assert.deepEqual(titles(filterEntries(deep, "UBER scopes", preview)), ["Closures"]);
  assert.deepEqual(titles(filterEntries(deep, "  ", preview)), titles(deep));
  assert.deepEqual(filterEntries(deep, "nothing", preview), []);
});

test("sorting by last change or title, each way", () => {
  const entries = placeEntries(index, { kind: "page", id: coding.id }, true);
  assert.deepEqual(titles(sortEntries(entries, { by: "updated", dir: "desc" })), ["Snippets", "JavaScript", "Closures", "Rust"]);
  assert.deepEqual(titles(sortEntries(entries, { by: "updated", dir: "asc" })), ["Rust", "Closures", "JavaScript", "Snippets"]);
  assert.deepEqual(titles(sortEntries(entries, { by: "title", dir: "asc" })), ["Closures", "JavaScript", "Rust", "Snippets"]);
  assert.deepEqual(titles(sortEntries(entries, { by: "title", dir: "desc" })), ["Snippets", "Rust", "JavaScript", "Closures"]);
});

test("the settings on the device are read leniently", () => {
  assert.deepEqual(docListPrefsOf(null), DOCLIST_DEFAULT_PREFS);
  assert.deepEqual(docListPrefsOf("{broken"), DOCLIST_DEFAULT_PREFS);
  assert.deepEqual(docListPrefsOf('{"by":"title","deep":true}'), { by: "title", dir: "asc", deep: true });
  assert.deepEqual(docListPrefsOf({ by: "x", dir: "asc" }), { by: "updated", dir: "asc", deep: false });
});

test("the place: as chosen while it exists, else the open page's space", () => {
  const spaces = [{ id: S }, { id: S2 }];
  assert.deepEqual(parsePlace(placeKey({ kind: "page", id: coding.id })), { kind: "page", id: coding.id });
  assert.equal(parsePlace("page:nope"), null);
  assert.equal(parsePlace(null), null);
  assert.deepEqual(shownPlace({ kind: "page", id: coding.id }, pages, spaces, other), { kind: "page", id: coding.id });
  // Gone (trash, archive, a space removed): the open page's space.
  assert.deepEqual(shownPlace({ kind: "page", id: trashed.id }, pages, spaces, other), { kind: "space", id: S2 });
  assert.deepEqual(shownPlace({ kind: "page", id: archived.id }, pages, spaces, null), { kind: "space", id: S });
  assert.deepEqual(shownPlace({ kind: "space", id: S2 }, pages, [{ id: S }, { id: S2, deleted_at: "x" }], null), { kind: "space", id: S });
  assert.equal(shownPlace(null, [], [], null), null);
});
