// The search of a database's records through its cell index (#1170, #1171,
// modules/databases/cell-search.ts): it finds exactly what queryRows() finds over every
// record the person sees – every column or one, short and long queries,
// accents, formulas, rollups, names of people and related records, the
// records' text, cells of no property, properties left out of the search –
// and stays current as records, properties and texts change. Hidden
// records and properties stay hidden, encrypted databases are never
// indexed. A large database answers from the index, not from a scan of
// every record. Runs on SQLite and, with DATABASE_URL, on PostgreSQL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page, Row, View } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-cell-search-"));
const { id, run, one, all, transaction } = await import("../modules/platform/db");
const { bootstrap, command, rows } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { queryRows } = await import("../modules/database-model/database");
const { queryDatabaseRows } = await import("../modules/databases/database-query");
const { visibleRows } = await import("../modules/record-access/row-access");
const { visibleFields } = await import("../modules/database-model/visible-fields");
const { relatedData } = await import("../modules/database-model/related-data");
const { recordPreviews } = await import("../modules/databases/record-previews");
const { windowRows } = await import("../modules/api/row-window");
const { searchCells, syncCellSearch, fieldKeys } = await import("../modules/databases/cell-search");
const { searchWorkspace, drainSearchIndex } = await import("../modules/search/search-index");
const { storedFieldsSchema } = await import("../modules/shared/stored-fields");
const { createdResult } = await import("./helpers/created-result");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
}
const ana = await person("Ana"),
  ben = await person("Benedikt");
const wid = await createWorkspace(ana.id, "Suche");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(ana, wid)).spaces[0].id;
async function database(title: string, fields: Field[], views: View[] = [{ id: "all", name: "Alle", type: "table", filters: [], sorts: [] }]) {
  const pid = createdResult(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "database" })).id;
  await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views), pid);
  return pid;
}
const pageOf = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
let seed = 1170;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];

const customers = await database("Kunden", [
  { id: "title", name: "Name", type: "text" },
  { id: "budget", name: "Budget", type: "number" },
]);
const customerIds: string[] = [];
for (const [i, name] of ["Müller GmbH", "Schmidt & Söhne", "Zebra AG", "Ökowerk"].entries()) {
  const rid = id();
  customerIds.push(rid);
  await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", rid, customers, JSON.stringify({ title: name, budget: (i + 1) * 100 }), i, ana.id);
}
const fields = [
  { id: "title", name: "Auftrag", type: "text" },
  { id: "notes", name: "Notizen", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt", "Ärger"] },
  { id: "tags", name: "Tags", type: "multiselect", options: ["Eilig", "Größe"] },
  { id: "amount", name: "Betrag", type: "number" },
  { id: "due", name: "Fällig", type: "date" },
  { id: "done", name: "Erledigt", type: "checkbox" },
  { id: "owner", name: "Zuständig", type: "person" },
  { id: "customer", name: "Kunde", type: "relation", relationPage: customers },
  { id: "creator", name: "Erstellt von", type: "created_by" },
  { id: "ticket", name: "Nummer", type: "id", prefix: "AB" },
  { id: "gross", name: "Brutto", type: "formula", formula: "Betrag * 2" },
  { id: "label", name: "Etikett", type: "formula", formula: 'Auftrag + " / " + Status' },
  { id: "age", name: "Alter", type: "formula", formula: "dateBetween(today(), Fällig, \"days\")" },
  { id: "budget", name: "Budget", type: "rollup", relationField: "customer", rollupField: "budget", aggregate: "sum" },
  { id: "secret", name: "Marge", type: "text", access: { read: "owners" } },
  { id: "internal", name: "Intern", type: "text", searchable: false },
] satisfies Field[];
const views = [
  { id: "all", name: "Alle", type: "table", filters: [], sorts: [] },
  { id: "sorted", name: "Sortiert", type: "table", filters: [], sorts: [{ field: "amount", direction: "desc" }], filterGroup: { kind: "group", join: "and", rules: [{ kind: "condition", field: "status", op: "neq", value: "Erledigt" }] } },
  { id: "computed", name: "Berechnet", type: "list", filters: [], sorts: [{ field: "gross", direction: "asc" }] },
] satisfies View[];
const orders = await database("Aufträge", fields, views);
const texts = [undefined, "", "Alpha", "alpha beta", "ÄPFEL und Birnen", "straße", "Kelvin K", "İstanbul", "**fett** und _kursiv_", "Zebrafink", "a-100", "x\\*y", 5, true, ["Alpha", "Beta"], { a: 1 }];
for (let i = 0; i < 160; i++) {
  const cells: Row["cells"] = {};
  const set = (key: string, pool: readonly unknown[]) => {
    const v = pick(pool);
    if (v !== undefined) cells[key] = v;
  };
  set("title", texts);
  set("notes", texts);
  set("status", [undefined, "Offen", "Erledigt", "Ärger", ""]);
  set("tags", [undefined, [], ["Eilig"], ["Größe", "Eilig"]]);
  set("amount", [undefined, 0, 12.5, 100, 4711, -3]);
  set("due", [undefined, "2026-01-05", "2026-12-24", "2026-03-01T10:00:00Z"]);
  set("done", [undefined, true, false]);
  set("owner", [undefined, ana.id, ben.id, [ana.id, ben.id], "ghost"]);
  set("customer", [undefined, [], [pick(customerIds)], [pick(customerIds), pick(customerIds)]]);
  set("secret", [undefined, "geheim-alpha", "marge"]);
  set("internal", [undefined, "nur intern zebrafink", "alpha intern"]);
  // A cell of no property.
  if (rand() < 0.2) cells.stale = pick(["altes Alpha", "Rest", 7]);
  await run(
    "INSERT INTO rows(id,page_id,cells,position,created_by,number,access,content) VALUES(?,?,?,?,?,?,?,?)",
    id(),
    orders,
    JSON.stringify(cells),
    i,
    pick([ana.id, ben.id]),
    i + 1,
    rand() < 0.15 ? "private" : "inherit",
    rand() < 0.1 ? pick(["<p>Lieferung nach Zürich</p>", "Rückruf bei Alpha", ""]) : "",
  );
}
const now = new Date("2026-01-05T12:00:00Z");
const members = [
  { id: ana.id, name: "Ana" },
  { id: ben.id, name: "Benedikt" },
];

// What the view in the browser shows over every record the person sees.
async function reference(user: Identity, pid: string, v: View, query: string, searchIn = "") {
  const page = await pageOf(pid);
  const stored = storedFieldsSchema.parse(JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pid))!.fields));
  const shown = await visibleFields(user, page, stored);
  const records = await visibleRows(user, page, await rows(pid));
  const { previews } = await recordPreviews(pid, records);
  for (const r of records) r.preview = previews.get(r.id);
  const { related, relatedSchemas } = await relatedData(user, page);
  return { fields: shown, rows: queryRows(records, shown, v, query, related, relatedSchemas, now, { members, ...(!!searchIn && { searchIn }) }) };
}
async function same(user: Identity, pid: string, v: View, query: string, searchIn = "") {
  const expected = await reference(user, pid, v, query, searchIn);
  const got = await queryDatabaseRows(user, await pageOf(pid), expected.fields, v, { query, searchIn: searchIn || undefined, now, labels: { members } });
  const label = JSON.stringify({ user: user.name, view: v.id, query, searchIn });
  assert.equal(got.total, expected.rows.length, `total ${label}`);
  assert.deepEqual(
    got.rows.map((r) => r.id),
    expected.rows.map((r) => r.id),
    `ids ${label}`,
  );
  return expected.rows.length;
}
const QUERIES = ["a", "al", "alpha", "ALPHA", "äpfel", "Apfel", "straße", "k", "kelvin", "i̇stanbul", "fett", "**", "x\\*y", "zebrafink", "intern", "AB-1", "ab-12", "200", "4711", "true", "ana", "Bene", "müller", "söhne", "Zürich", "rückruf", "altes", "offen", "ärger", "2026-01", "geheim", "#ACCESS", "\"", "%", "_", " ", "a, b"];

test("every query finds what queryRows() finds, for every column and one", async () => {
  let found = 0;
  for (const user of [ana, ben])
    for (const v of views) for (const q of QUERIES) found += await same(user, orders, v, q);
  assert.ok(found > 500, `the queries find records (${found})`);
  // One column at a time: its text and names, not the record's text.
  for (const f of fields) for (const q of ["alpha", "a", "ana", "müller", "AB-1", "zebrafink", "offen", "24", "#access"]) await same(ana, orders, views[0], q, f.id);
  // A hidden column is not searched for who may not see it.
  await same(ben, orders, views[0], "geheim", "secret");
  assert.equal((await queryDatabaseRows(ben, await pageOf(orders), await visibleFields(ben, await pageOf(orders), fields), views[0], { query: "geheim", searchIn: "secret" })).total, 0);
});

test("the index answers: kept formulas, names and texts without computing every record", async () => {
  const page = await pageOf(orders);
  const keys = fieldKeys(fields);
  // Formulas of the record alone are kept, those with today() or reading a
  // rollup are not; rollups never.
  assert.ok(keys.gross && keys.label);
  assert.equal(keys.age, null);
  assert.equal(keys.budget, null);
  const hits = (await searchCells(page, await visibleFields(ana, page, fields), new Set(), "zebrafink", { labels: { members } }))!;
  assert.ok(hits.ids.size > 0);
  // Left out of the search: "Intern" is not among what is computed or searched.
  assert.deepEqual(hits.computed.map((f) => f.id).sort(), ["age", "budget"]);
  // One column: only it.
  const one_ = (await searchCells(page, fields, new Set(), "zebrafink", { labels: { members, searchIn: "internal" } }))!;
  assert.deepEqual(one_.computed, []);
  assert.ok(one_.ids.size > 0);
});

test("the index follows new, changed and deleted records, properties and texts", async () => {
  const v = views[0];
  const pid = await database("Wechsel", [
    { id: "title", name: "Name", type: "text" },
    { id: "code", name: "Code", type: "text" },
    { id: "n", name: "Zahl", type: "number" },
  ]);
  const add = async (cells: Row["cells"]) => createdResult(await command(ana, { action: "row.create", pageId: pid, cells })).id;
  const a = await add({ title: "Erster", code: "QX-1" });
  const b = await add({ title: "Zweiter", code: "QX-2", n: 42 });
  const count = async (q: string, searchIn = "") => {
    const page = await pageOf(pid);
    const shown = await visibleFields(ana, page, JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pid))!.fields));
    return (await queryDatabaseRows(ana, page, shown, v, { query: q, searchIn: searchIn || undefined })).rows.map((r) => r.id).sort();
  };
  assert.deepEqual(await count("qx-"), [a, b].sort());
  // Changed, through the command and straight in the table.
  const version = Number((await one<{ version: number }>("SELECT version FROM rows WHERE id=?", a))!.version);
  await command(ana, { action: "row.update", pageId: pid, rowId: a, version, cells: { title: "Erster", code: "ZZ-9" } });
  assert.deepEqual(await count("qx-"), [b]);
  assert.deepEqual(await count("zz-9"), [a]);
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "Erster", code: "QX-7" }), a);
  assert.deepEqual(await count("qx-"), [a, b].sort());
  // Deleted.
  await run("DELETE FROM rows WHERE id=?", b);
  assert.deepEqual(await count("qx-"), [a]);
  // A record's text.
  await run("UPDATE rows SET content=? WHERE id=?", "<p>Notiz über Kaffeebohnen</p>", a);
  assert.deepEqual(await count("kaffee"), [a]);
  // A new formula property, then a changed one: their texts follow.
  const c = await add({ title: "Dritter", n: 3 });
  const schema = async (fs: Field[]) => run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fs), pid);
  await schema([
    { id: "title", name: "Name", type: "text" },
    { id: "code", name: "Code", type: "text" },
    { id: "n", name: "Zahl", type: "number" },
    { id: "f", name: "Formel", type: "formula", formula: "Zahl * 1000" },
  ]);
  assert.deepEqual(await count("3000"), [c]);
  await schema([
    { id: "title", name: "Name", type: "text" },
    { id: "code", name: "Code", type: "text" },
    { id: "n", name: "Zahl", type: "number" },
    { id: "f", name: "Formel", type: "formula", formula: "Zahl * 7000" },
  ]);
  assert.deepEqual(await count("3000"), []);
  assert.deepEqual(await count("21000"), [c]);
  // A removed property: its cells (left by an earlier version; database.update
  // drops them now) are cells of no property, never searched (nor by queryRows).
  await schema([{ id: "title", name: "Name", type: "text" }, { id: "n", name: "Zahl", type: "number" }]);
  assert.deepEqual(await count("qx-7"), []);
  assert.deepEqual(await count("21000"), []);
  // The ticket prefix.
  await schema([{ id: "title", name: "Name", type: "text" }, { id: "nr", name: "Nr", type: "id", prefix: "KD" }]);
  await run("UPDATE rows SET number=5 WHERE id=?", c);
  assert.deepEqual(await count("kd-5"), [c]);
  await schema([{ id: "title", name: "Name", type: "text" }, { id: "nr", name: "Nr", type: "id", prefix: "XY" }]);
  assert.deepEqual(await count("kd-5"), []);
  assert.deepEqual(await count("xy-5", "nr"), [c]);
  // A rebuild from nothing gives the same (the index is derived).
  await run("DELETE FROM cell_search");
  assert.deepEqual(await count("xy-5"), [c]);
});

test("windows: the search runs over the whole table, beyond the first window, one column or all", async () => {
  const pid = await database("Fenster", [
    { id: "title", name: "Kunde", type: "text" },
    { id: "order", name: "Auftragsnummer", type: "text" },
    { id: "city", name: "Ort", type: "text" },
    { id: "amount", name: "Betrag", type: "number" },
  ]);
  await transaction(async () => {
    for (let i = 0; i < 1500; i++)
      await run(
        "INSERT INTO rows(id,page_id,cells,position,created_by,access) VALUES(?,?,?,?,?,?)",
        id(),
        pid,
        JSON.stringify({ title: i === 1400 ? "Hannelore Zylinder" : `Kunde ${i}`, order: `B-${10000 + i}`, city: i % 3 ? "Berlin" : "Bremen 10007", amount: i }),
        i,
        ana.id,
        i === 1450 ? "private" : "inherit",
      );
  });
  const win = async (user: Identity, query: string, searchIn?: string, offset = 0, limit = 200) => {
    const answer = await windowRows(user, pid, { view: "all", query, searchIn, offset, limit });
    assert.ok("rows" in answer, "a window of records");
    return answer;
  };
  const far = await win(ana, "zylinder");
  assert.equal(far.total, 1);
  assert.equal(far.rows[0]?.cells?.title, "Hannelore Zylinder");
  // The footer (its own request after the window) sums what is found.
  const footer = await windowRows(ana, pid, { view: "all", query: "zylinder", summaries: true });
  assert.ok("summaries" in footer, "the footer's calculations");
  assert.ok(JSON.stringify(footer.summaries).includes("1400"));
  // One column, all columns: "10007" is an order number and in a city's text.
  assert.equal((await win(ana, "10007")).total, 1 + 500);
  assert.equal((await win(ana, "10007", "order")).total, 1);
  assert.equal((await win(ana, "10007", "city")).total, 500);
  // Windows of the found records, stitched, are all of them, in order.
  const all_ = await win(ana, "berlin", undefined, 0, 1000);
  const rest = await win(ana, "berlin", undefined, 1000, 1000);
  assert.equal(all_.total, 1000);
  assert.equal(all_.rows.length + rest.rows.length, 1000);
  // A private record of someone else is not found by who may not see it.
  await run("UPDATE rows SET created_by=? WHERE page_id=? AND access='private'", ben.id, pid);
  assert.equal((await win(ana, "B-11450")).total, 1);
  const benSees = await win(ben, "B-11450");
  assert.equal(benSees.total, 1);
  await run("UPDATE rows SET created_by=? WHERE page_id=? AND access='private'", ana.id, pid);
  assert.equal((await win(ben, "B-11450")).total, 0);
  assert.equal((await win(ana, "B-11450")).total, 1);
});

test("a property left out of the search: not in all columns, nor in the workspace search; still as the one column", async () => {
  const page = await pageOf(orders);
  const shown = await visibleFields(ana, page, fields);
  const all_ = await queryDatabaseRows(ana, page, shown, views[0], { query: "nur intern" });
  assert.equal(all_.total, 0);
  const one_ = await queryDatabaseRows(ana, page, shown, views[0], { query: "nur intern", searchIn: "internal" });
  assert.ok(one_.total > 0);
  await drainSearchIndex();
  const hits = await searchWorkspace(ana, wid, "nur intern");
  assert.ok(!hits.some((h) => h.id === orders && h.rowId), JSON.stringify(hits));
});

test("encrypted databases are never indexed", async () => {
  const pid = await database("Verschlüsselt", [{ id: "title", name: "Name", type: "text" }]);
  await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", id(), pid, JSON.stringify({ title: "klartext-geheim" }), 0, ana.id);
  assert.ok(await syncCellSearch(pid));
  const count = async () => Number((await one<{ n: number }>("SELECT count(*) AS n FROM cell_search WHERE page_id=?", pid))?.n || 0);
  assert.ok((await count()) > 0);
  const page = await pageOf(pid);
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", page.space_id);
  try {
    assert.equal(await syncCellSearch(pid), null);
    assert.equal(await count(), 0);
    assert.equal(await searchCells(page, [{ id: "title", name: "Name", type: "text" }], new Set(), "klartext"), null);
  } finally {
    await run("UPDATE spaces SET encrypted=0 WHERE id=?", page.space_id);
  }
});

// A CI-sized large database: a search for an order number answers from the
// index – far faster than computing every record (what the search did
// before #1170) and within a budget generous enough for a slow runner.
test("a large database answers a search from the index", async () => {
  const N = 20_000;
  const pid = await database("Groß", [
    { id: "title", name: "Kunde", type: "text" },
    { id: "order", name: "Auftragsnummer", type: "text" },
    { id: "city", name: "Ort", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Offen", "Bezahlt"] },
    { id: "amount", name: "Betrag", type: "number" },
    { id: "gross", name: "Brutto", type: "formula", formula: "Betrag * 1.19" },
  ]);
  // Many records per statement: quick on PostgreSQL as well.
  for (let start = 0; start < N; start += 500) {
    const values = Array.from({ length: 500 }, (_, k) => {
      const i = start + k;
      return [id(), pid, JSON.stringify({ title: `${pick(["Anna", "Ben", "Clara"])} ${pick(["Müller", "Weber", "Koch"])}`, order: `C-${200000 + i}`, city: pick(["Berlin", "Köln"]), status: pick(["Offen", "Bezahlt"]), amount: i }), i, ana.id];
    });
    await run(`INSERT INTO rows(id,page_id,cells,position,created_by) VALUES ${values.map(() => "(?,?,?,?,?)").join(",")}`, ...values.flat());
  }
  // Built ahead (as the search worker does for large databases).
  await syncCellSearch(pid);
  const order = `C-${200000 + N - 7}`;
  // A search as the table asks for it: the first window with the footer.
  const search = async () => (await windowRows(ana, pid, { view: "all", query: order, offset: 0, limit: 200 })).total;
  await search();
  const times: number[] = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    assert.equal(await search(), 1);
    times.push(performance.now() - start);
  }
  const indexed = Math.min(...times);
  // What it cost without the index: every record computed and searched.
  const page = await pageOf(pid);
  const stored = storedFieldsSchema.parse(JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pid))!.fields));
  const start = performance.now();
  const records = await all<Row & { cells: string }>("SELECT * FROM rows WHERE page_id=?", pid);
  const scanned = queryRows(records.map((r) => ({ ...r, cells: JSON.parse(r.cells) })), stored, { id: "all", name: "Alle", type: "table", filters: [], sorts: [] }, order);
  const scan = performance.now() - start;
  assert.equal(scanned.length, 1);
  console.log(`search in ${N} records: ${Math.round(indexed)} ms from the index, ${Math.round(scan)} ms scanning (${page.title})`);
  assert.ok(indexed < 1500, `the search took ${Math.round(indexed)} ms`);
  assert.ok(indexed < scan / 3, `the index (${Math.round(indexed)} ms) is far faster than a scan (${Math.round(scan)} ms)`);
});
