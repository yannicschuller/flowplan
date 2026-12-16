// The in-view search and text sorts of large databases: with the kept
// computed cells, search texts and collation ranks (QueryCache) a view
// finds and orders the same records as without them – accents, case, empty
// values, people by name, numbers in texts – also while typing letter by
// letter and after records or names change.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Field, Row, View } from "../modules/shared/types";
import { cellText, collationOrder, createQueryCache, queryRows, rowComparator } from "../modules/database-model/database";
import { SEARCH_DELAY_MS, SEARCH_INSTANT_ROWS, searchDelay } from "../modules/databases/ui/use-applied-search";

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt", "Überfällig"] },
  { id: "amount", name: "Betrag", type: "number" },
  { id: "who", name: "Person", type: "person" },
  { id: "tags", name: "Tags", type: "multiselect", options: ["rot", "Grün", "BLAU"] },
  { id: "note", name: "Notiz", type: "text" },
];
const members = [
  { id: "u1", name: "Zoë Müller" },
  { id: "u2", name: "ÅSA Berg" },
];
const row = (id: string, cells: Row["cells"], position: number, extra: Partial<Row> = {}): Row => ({
  id, page_id: "page", cells, position, version: 1, created_at: "", updated_at: "", created_by: "", updated_by: "", ...extra,
});
const view = (sorts: View["sorts"] = []): View => ({ id: "v", name: "V", type: "table", filters: [], sorts });
const titles = ["Café", "cafe", "CAFÉ", "Ärger", "arger", "Item 2", "Item 10", "item 1", "01", "1", "", "Straße", "STRASSE", "Œuvre", "zebra", "Zebra", "ñandú", "Nandu"];
let seed = 7;
const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
const rows: Row[] = Array.from({ length: 400 }, (_, i) =>
  row(
    `r${i}`,
    {
      title: pick(titles),
      status: pick(["Offen", "Erledigt", "Überfällig", "", null]),
      amount: pick([0, 1, 2.5, -3, 10, null, ""]),
      who: pick(["u1", "u2", "", null, "unknown"]),
      tags: pick([[], ["rot"], ["Grün", "BLAU"], null]),
      ...(!(random() < 0.3) && { note: pick(["Rückruf", "RÜCKRUF morgen", "éclair", "éclair", "", "ΟΔΟΣ"]) }),
    },
    i,
    random() < 0.1 ? { preview: { text: pick(["Inhalt mit Umlaut ÄÖÜ", "plain body"]), html: "", hasContent: true } } : {},
  ),
);
const ids = (list: { id: string }[]) => list.map((r) => r.id);
const sortsToTry: View["sorts"][] = [
  [],
  [{ field: "title", direction: "asc" }],
  [{ field: "title", direction: "desc" }],
  [{ field: "status", direction: "asc" }, { field: "title", direction: "desc" }],
  [{ field: "who", direction: "asc" }],
  [{ field: "amount", direction: "desc" }],
  [{ field: "tags", direction: "asc" }, { field: "note", direction: "asc" }],
];
const queries = ["", "c", "ca", "caf", "café", "CAFÉ", "ä", "Ä", "ss", "straße", "zoë", "zoe", "åsa", "berg", "rot", "grün", "1", "10", "éclair", "οδος", "ΟΔΟΣ", "umlaut äöü", "nothing", " "];

test("with the cache a view finds and orders the same records as without, letter by letter", () => {
  const labels = { members };
  for (const sorts of sortsToTry) {
    const cache = createQueryCache();
    for (const query of queries) {
      const plain = queryRows(rows, fields, view(sorts), query, {}, {}, new Date(0), labels);
      const cached = queryRows(rows, fields, view(sorts), query, {}, {}, new Date(0), labels, cache);
      assert.deepEqual(ids(cached), ids(plain), `${JSON.stringify(sorts)} "${query}"`);
      assert.deepEqual(cached.map((r) => r.cells), plain.map((r) => r.cells));
    }
  }
});

test("the search: case-insensitive, accents as typed, people by name, record contents, empty values never match", () => {
  const found = (query: string) => ids(queryRows(rows, fields, view(), query, {}, {}, new Date(0), { members }, createQueryCache()));
  const reference = (query: string) =>
    rows
      .filter((r) => {
        const q = query.toLowerCase();
        const texts = [
          r.preview?.text ?? "",
          ...fields.map((f) => cellText(r.cells[f.id])),
          ...(z.string().safeParse(r.cells.who).success ? [members.find((m) => m.id === r.cells.who)?.name ?? ""] : []),
        ];
        return texts.some((text) => text.toLowerCase().includes(q));
      })
      .map((r) => r.id);
  for (const query of queries.filter(Boolean)) assert.deepEqual(found(query).sort(), reference(query).sort(), query);
  // "Café" and "cafe" differ by the accent: a search for "café" finds only
  // the accented ones (as before), in any case.
  const title = (id: string) => String(rows.find((r) => r.id === id)!.cells.title);
  assert.ok(found("café").length > 0);
  assert.ok(found("café").every((id) => ["Café", "CAFÉ"].includes(title(id))));
  assert.ok(found("cafe").every((id) => title(id) === "cafe"));  // A separator inside the query falls back to looking at each text.
  assert.deepEqual(found("rot\u0000grün"), []);
});

test("changed records and names are seen through the cache", () => {
  const cache = createQueryCache();
  const list = [row("a", { title: "Alpha", who: "u1" }, 0), row("b", { title: "Beta", who: "u2" }, 1)];
  const search = (data: Row[], query: string, labels = { members }) => ids(queryRows(data, fields, view([{ field: "title", direction: "asc" }]), query, {}, {}, new Date(0), labels, cache));
  assert.deepEqual(search(list, "alp"), ["a"]);
  // A record edited: a new object (as the view's data is replaced).
  const edited = [list[0], { ...list[1], cells: { ...list[1].cells, title: "Alpaka" }, version: 2 }];
  assert.deepEqual(search(edited, "alp"), ["b", "a"]);
  // The new title sorts by its own rank ("Alpaka" before "Alpha").
  assert.deepEqual(ids(queryRows(edited, fields, view([{ field: "title", direction: "desc" }]), "", {}, {}, new Date(0), { members }, cache)), ["a", "b"]);
  // A person renamed: the names come with new labels.
  assert.deepEqual(search(edited, "zoë"), ["a"]);
  assert.deepEqual(search(edited, "zoë", { members: [{ id: "u1", name: "Anna" }, { id: "u2", name: "Zoë" }] }), ["b"]);
});

test("collation ranks order like the collator, equal ones (numeric '01' and '1') share a rank", () => {
  const order = collationOrder(["Item 10", "item 2", "01", "1", "Ärger", "arger", "Zebra", "zebra"]);
  assert.equal(order.get("01"), order.get("1"));
  assert.ok(order.get("item 2")! < order.get("Item 10")!);
  assert.ok(order.get("arger")! < order.get("Ärger")!);
  assert.ok(order.get("Zebra")! > order.get("arger")!);
  // The comparator with ranks gives the order of the one without.
  const computed = rows.map((r) => ({ ...r }));
  for (const sorts of sortsToTry) {
    const before = [...computed].sort(rowComparator(fields, view(sorts), {}, {}, { members }));
    const ranked = [...computed].sort(rowComparator(fields, view(sorts), {}, {}, { members }, computed, new Map()));
    // Ranks over more records than are sorted (the cache keeps those of all).
    const half = computed.slice(0, 200);
    const partial = [...half].sort(rowComparator(fields, view(sorts), {}, {}, { members }, computed));
    assert.deepEqual(ids(ranked), ids(before), JSON.stringify(sorts));
    assert.deepEqual(ids(partial), ids([...half].sort(rowComparator(fields, view(sorts), {}, {}, { members }))));
  }
});

test("a small database searches as you type, a large one after a pause", () => {
  assert.equal(searchDelay(0), 0);
  assert.equal(searchDelay(SEARCH_INSTANT_ROWS - 1), 0);
  assert.equal(searchDelay(SEARCH_INSTANT_ROWS), SEARCH_DELAY_MS);
  assert.equal(searchDelay(70_000), SEARCH_DELAY_MS);
  // About 150 ms (#1171): long enough to wait for the next letter, short
  // enough to feel like searching as you type.
  assert.ok(SEARCH_DELAY_MS >= 120 && SEARCH_DELAY_MS <= 250);
});
