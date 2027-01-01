// A large database's records in windows (lib/row-window.ts): the windows
// of a view, stitched together, are exactly what queryRows() over every
// record the person sees gives (ids, order, total) – for filters, sorts, a
// saved order and the search, for an owner and for a member with private
// records and a hidden property. The footer's calculations, "select all"
// and the CSV export cover every record of the view; nothing hidden is in
// any of them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page, Row, View } from "../lib/types";
import { statementsOf } from "./helpers/statements";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-row-window-"));
const { id, run, one, sql } = await import("../lib/db");
const { bootstrap, command, rows, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { queryRows } = await import("../lib/database");
const { visibleRows } = await import("../lib/row-access");
const { visibleFields } = await import("../lib/field-access");
const { relatedData } = await import("../lib/related-data");
const { recordPreviews } = await import("../lib/record-previews");
const { columnSummary, calculationFor } = await import("../lib/database-summary");
const { windowRows, windowCsv, WINDOW_MAX } = await import("../lib/row-window");
const { ROWS_BULK_MAX } = await import("../lib/bulk-limits");
const { expandRows } = await import("../components/page-rows");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
}
const ana = await person("Ana"),
  ben = await person("Ben"),
  eve = await person("Eve");
const wid = await createWorkspace(ana.id, "Fenster");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(ana, wid)).spaces[0].id;
const pid = ((await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Bestellungen", kind: "database" })) as { id: string }).id;
const fields: Field[] = [
  { id: "title", name: "Bestellung", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Bezahlt", "Versandt"] },
  { id: "amount", name: "Betrag", type: "number" },
  { id: "qty", name: "Menge", type: "number" },
  { id: "date", name: "Datum", type: "date" },
  { id: "owner", name: "Zuständig", type: "person" },
  { id: "total", name: "Summe", type: "formula", formula: "Betrag * Menge" },
  { id: "secret", name: "Marge", type: "text", access: { read: "owners" } },
] as Field[];
const views = [
  { id: "all", name: "Alle", type: "table" },
  { id: "open", name: "Offen", type: "table", filterGroup: { kind: "group", join: "and", rules: [{ kind: "condition", field: "status", op: "eq", value: "Offen" }] }, sorts: [{ field: "amount", direction: "desc" }] },
  { id: "big", name: "Groß", type: "list", filterGroup: { kind: "group", join: "or", rules: [{ kind: "condition", field: "total", op: "gt", value: "500" }, { kind: "condition", field: "date", op: "before", value: "2026-03-01" }] }, sorts: [{ field: "owner", direction: "asc" }, { field: "title", direction: "desc" }] },
  { id: "calc", name: "Rechnen", type: "table", calculations: { qty: "average", status: "count", amount: "none" } },
  // Calculations of stored properties only: just their cells are read.
  { id: "light", name: "Leicht", type: "table", calculations: { total: "none", qty: "max", status: "count", date: "earliest_date" } },
  { id: "lightFiltered", name: "Leicht gefiltert", type: "table", calculations: { total: "none", owner: "count_values" }, filterGroup: { kind: "group", join: "and", rules: [{ kind: "condition", field: "qty", op: "gt", value: "3" }] }, sorts: [{ field: "date", direction: "desc" }] },
].map((v) => ({ filters: [], sorts: [], ...v })) as unknown as View[];
await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views), pid);
let seed = 11;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
for (let i = 0; i < 230; i++) {
  await run(
    "INSERT INTO rows(id,page_id,cells,position,created_by,access) VALUES(?,?,?,?,?,?)",
    id(),
    pid,
    JSON.stringify({
      title: `Bestellung ${pick(["Alpha", "beta", "Gamma", "Äpfel"])} ${i}`,
      status: pick(["Offen", "Bezahlt", "Versandt", ""]),
      amount: Math.round(rand() * 10000) / 100,
      qty: 1 + Math.floor(rand() * 9),
      date: `2026-0${1 + Math.floor(rand() * 6)}-1${Math.floor(rand() * 9)}`,
      owner: pick([ana.id, ben.id, ""]),
      secret: `marge-${i}`,
    }),
    i * 2 + (rand() < 0.1 ? 1 : 0),
    pick([ana.id, ben.id]),
    rand() < 0.12 ? "private" : rand() < 0.1 ? "readonly" : "inherit",
  );
}
// A record text the search finds through its preview.
const withText = (await rows(pid))[5];
await run("UPDATE rows SET content=?,access='inherit' WHERE id=?", "<p>Lieferung nach Zürich</p>", withText.id);
const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
const members = [
  { id: ana.id, name: "Ana" },
  { id: ben.id, name: "Ben" },
];

// What the view in the browser would show over every record.
async function reference(user: Identity, viewId: string, query = "") {
  const shown = await visibleFields(user, page, fields);
  const records = await visibleRows(user, page, await rows(pid));
  const { previews } = await recordPreviews(pid, records);
  for (const r of records) r.preview = previews.get(r.id);
  const { related, relatedSchemas } = await relatedData(user, page);
  const view = views.find((v) => v.id === viewId)!;
  return { fields: shown, rows: queryRows(records, shown, view, query, related, relatedSchemas, new Date(), { members }) };
}
type Window = { total: number; rows: Record<string, unknown>[]; summaries?: Record<string, unknown>; cursor: string };
async function stitched(user: Identity, viewId: string, query = "", step = 17) {
  const out: Record<string, unknown>[] = [];
  let first: Window | null = null;
  for (let offset = 0; ; offset += step) {
    const w = (await windowRows(user, pid, { view: viewId, query, offset, limit: step })) as Window;
    first ??= w;
    out.push(...w.rows);
    if (offset + step >= w.total) break;
  }
  return { first: first!, rows: out };
}

test("the windows of a view are what queryRows() gives over every record", async () => {
  for (const user of [ana, ben])
    for (const viewId of ["all", "open", "big", "calc", "lightFiltered"])
      for (const query of ["", "alpha", "zürich", "Ben"]) {
        const expected = await reference(user, viewId, query);
        const got = await stitched(user, viewId, query);
        const label = `${user.name} ${viewId} ${query}`;
        assert.equal(got.first.total, expected.rows.length, `total ${label}`);
        assert.deepEqual(got.rows.map((r) => r.id), expected.rows.map((r) => r.id), `ids ${label}`);
        // Stored cells, put back together as the app does: what the view
        // computes from them is what the reference computed.
        const whole = expandRows(got.rows, pid, "owner");
        assert.ok(whole.every((r) => r.page_id === pid));
        assert.ok(whole.every((r) => !("total" in r.cells)), `computed cells are not sent ${label}`);
      }
  // The search found the record by its text.
  assert.ok((await stitched(ana, "all", "zürich")).rows.some((r) => r.id === withText.id));
});

test("nothing hidden is in a window, the ids or the CSV", async () => {
  const hidden = new Set((await rows(pid)).filter((r) => r.access === "private" && r.created_by !== ben.id).map((r) => r.id));
  assert.ok(hidden.size > 3);
  for (const viewId of ["all", "open", "big", "calc"]) {
    const got = await stitched(ben, viewId);
    assert.ok(got.rows.every((r) => !hidden.has(String(r.id))), viewId);
    assert.ok(!JSON.stringify(got).includes("marge-"), `hidden property in ${viewId}`);
    const ids = (await windowRows(ben, pid, { view: viewId, ids: true })) as { ids: { id: string }[] };
    assert.ok(ids.ids.every((r) => !hidden.has(r.id)));
  }
  const all = (await windowRows(ben, pid, { all: true })) as Window;
  assert.ok(all.rows.every((r) => !hidden.has(String(r.id))));
  assert.ok(!JSON.stringify(all).includes("marge-"));
  let csv = "";
  for await (const chunk of (await windowCsv(ben, pid, { view: "all", columns: ["title", "secret", "amount"] })).chunks()) csv += chunk;
  assert.ok(!csv.includes("marge-"), "a hidden property is no column");
  assert.ok(!csv.includes("Marge"));
  // Someone who may not open the database gets nothing.
  await assert.rejects(() => windowRows(eve, pid, { view: "all" }), (e: { status?: number }) => e.status === 403 || e.status === 404);
  await assert.rejects(() => windowCsv(eve, pid, { view: "all" }), (e: { status?: number }) => e.status === 403 || e.status === 404);
  await assert.rejects(() => windowRows(ana, pid, { view: "gone" }), (e: { status?: number }) => e.status === 404);
});

test("every record: all=1 is the page's records, slim", async () => {
  for (const user of [ana, ben]) {
    const all = (await windowRows(user, pid, { all: true })) as Window;
    const full = (await pageData(user, pid, { presence: false })) as unknown as { rows: Row[]; role: string };
    assert.deepEqual(JSON.parse(JSON.stringify(expandRows(all.rows, pid, full.role))), JSON.parse(JSON.stringify(full.rows)));
    assert.equal(all.total, full.rows.length);
  }
});

test("every record in parts: the same records in the same order", async () => {
  // Two records at one position, on both sides of a part's end.
  const [, , tenth, eleventh] = (await rows(pid)).slice(7, 11);
  await run("UPDATE rows SET position=? WHERE id=?", tenth.position, eleventh.id);
  for (const user of [ana, ben]) {
    const whole = (await windowRows(user, pid, { all: true })) as Window;
    const seen = new Set(whole.rows.map((r) => String(r.id)));
    for (const limit of [10, 70, 230, 1000]) {
      const got: Record<string, unknown>[] = [];
      let after: string | undefined;
      do {
        const part = (await windowRows(user, pid, { all: true, limit, after })) as Window & { next?: string };
        assert.equal(part.total, whole.total);
        assert.ok(part.rows.length <= limit);
        got.push(...part.rows);
        after = part.next;
        // A part is whole, and names no record hidden from this person.
        if (after) assert.deepEqual([part.rows.length, seen.has(after.split("~")[1])], [limit, true]);
      } while (after);
      const byId = (list: Record<string, unknown>[]) => new Map(list.map((r) => [r.id, r]));
      assert.equal(got.length, whole.total, `${user.name} ${limit}`);
      assert.deepEqual(byId(got), byId(whole.rows));
      assert.deepEqual(got.map((r) => r.position), whole.rows.map((r) => r.position));
    }
  }
  await assert.rejects(() => windowRows(ana, pid, { all: true, limit: 10, after: "1 OR 1=1~x" }), (e: { status?: number }) => e.status === 400);
  await assert.rejects(() => windowRows(eve, pid, { all: true, limit: 10 }), (e: { status?: number }) => e.status === 403 || e.status === 404);
  await run("UPDATE rows SET position=? WHERE id=?", eleventh.position, eleventh.id);
});

test("the footer, select all and the CSV cover every record of the view", async () => {
  for (const user of [ana, ben])
    for (const viewId of ["all", "calc", "open", "light", "lightFiltered"]) {
      const expected = await reference(user, viewId);
      const view = views.find((v) => v.id === viewId)!;
      // The footer comes by its own request, after the window (no window
      // carries it, so the first one does not wait for every record).
      const footer = (await windowRows(user, pid, { view: viewId, summaries: true })) as Window;
      assert.equal(footer.total, expected.rows.length);
      for (const f of expected.fields) {
        const want = columnSummary(f, expected.rows, calculationFor(view.calculations, f.id));
        if (!want) continue;
        assert.deepEqual(footer.summaries?.[f.id], want, `${user.name} ${viewId} ${f.id}`);
      }
      for (const offset of [0, 10]) assert.equal(((await windowRows(user, pid, { view: viewId, offset, limit: 10 })) as Window).summaries, undefined);
      const ids = (await windowRows(user, pid, { view: viewId, ids: true })) as { ids: { id: string; version: number }[]; total: number };
      assert.equal(ids.total, expected.rows.length);
      assert.deepEqual(ids.ids.map((r) => r.id), expected.rows.slice(0, ROWS_BULK_MAX + 1).map((r) => r.id));
      const out = await windowCsv(user, pid, { view: viewId, columns: ["title", "amount", "total"] });
      let csv = "";
      for await (const chunk of out.chunks()) csv += chunk;
      const lines = csv.split("\r\n");
      assert.equal(lines[0], "Bestellung,Betrag,Summe");
      assert.equal(lines.length, expected.rows.length + 1);
      assert.equal(lines[1].split(",")[0], String(expected.rows[0].cells.title));
    }
  // The largest window.
  const big = (await windowRows(ana, pid, { view: "all", limit: 100_000 })) as Window;
  assert.equal(big.rows.length, Math.min(WINDOW_MAX, big.total));
});

test("a window or page is the view's only for the same search, column and page", async () => {
  const { windowState } = await import("../components/page-rows");
  const cursor = "12.abcdefghijklmnop";
  const want = { viewId: "all", query: "Müller", searchIn: "customer", all: false, spec: "", version: 0, offset: 50, size: 50 };
  const loaded = { ...want, total: 350, cursor };
  assert.deepEqual(windowState(loaded, want, cursor), { sameView: true, current: true, usable: true, fresh: true });
  // Another page of the same search: the one shown stays until it arrives.
  assert.deepEqual(windowState(loaded, { ...want, offset: 100 }, cursor), { sameView: true, current: false, usable: true, fresh: false });
  assert.deepEqual(windowState(loaded, { ...want, size: 100 }, cursor), { sameView: true, current: false, usable: true, fresh: false });
  // The same text in another column, or in every column: never shown.
  for (const searchIn of ["title", ""]) assert.deepEqual(windowState(loaded, { ...want, searchIn }, cursor), { sameView: false, current: false, usable: false, fresh: false });
  // A window kept from before the column choice counts as every column.
  const { searchIn: _s, ...old } = loaded;
  assert.equal(windowState(old, { ...want, searchIn: "" }, cursor).current, true);
  // The records changed: the page is loaded anew, shown meanwhile.
  assert.deepEqual(windowState(loaded, want, "13.abcdefghijklmnop"), { sameView: true, current: true, usable: true, fresh: false });
  // A growing window (no pages) is not a page, nor the other way round.
  const { offset: _o, size: _z, ...window } = want;
  assert.deepEqual(windowState({ ...window, total: 350, cursor }, window, cursor), { sameView: true, current: true, usable: true, fresh: true });
  assert.equal(windowState({ ...window, total: 350, cursor }, want, cursor).current, false);
  assert.equal(windowState(loaded, window, cursor).usable, false);
});

test("a view compared by computed cells is worked out once for all its windows", async (t) => {
  // On this thread, where its statements are seen (tests/worker-pool.test.ts: in a worker).
  process.env.FLOWPLAN_WORKERS = "0";
  t.after(() => delete process.env.FLOWPLAN_WORKERS);
  const count = async (request: Parameters<typeof windowRows>[2]) => {
    const { result, statements } = await statementsOf(() => windowRows(ben, pid, request));
    // A read of the database's records without naming them.
    return { answer: result as unknown as Window & { ids: { id: string; version: number }[] }, whole: statements.filter((s) => /FROM rows WHERE page_id=\?(?! AND id IN \(\?)/.test(s) && /SELECT \*/.test(s)).length };
  };
  const expected = (await reference(ben, "big")).rows.map((r) => r.id);
  assert.ok(expected.length > 60);
  const first = await count({ view: "big", offset: 0, limit: 20 });
  assert.equal(first.whole, 1);
  const got = first.answer.rows.map((r) => r.id);
  for (let offset = 20; offset < expected.length; offset += 20) {
    const next = await count({ view: "big", offset, limit: 20 });
    assert.equal(next.whole, 0, "a further window reads only its records");
    assert.equal(next.answer.total, expected.length);
    got.push(...next.answer.rows.map((r) => r.id));
  }
  assert.deepEqual(got, expected);
  const all = await count({ view: "big", ids: true });
  assert.equal(all.whole, 0);
  assert.deepEqual(all.answer.ids.map((r) => r.id), expected);
  assert.equal(all.answer.total, expected.length);
  // The first window is always worked out anew (now() in a formula, names).
  assert.equal((await count({ view: "big", offset: 0, limit: 20 })).whole, 1);
  // Another search, or another reader, has a list of its own.
  assert.equal((await count({ view: "big", query: "alpha", offset: 20, limit: 20 })).whole > 0, true);
  const byAna = (await windowRows(ana, pid, { view: "big", offset: 20, limit: 1000 })) as Window;
  assert.deepEqual(byAna.rows.map((r) => r.id), (await reference(ana, "big")).rows.slice(20).map((r) => r.id));

  // A change of a record: the next window is of the new state.
  const moved = (await one<{ id: string; version: number; cells: string }>("SELECT id,version,cells FROM rows WHERE id=?", expected[30]))!;
  await command(ana, { action: "row.update", pageId: pid, rowId: moved.id, version: moved.version, cells: { amount: 0, date: "2026-06-01" } });
  const after = (await windowRows(ben, pid, { view: "big", offset: 20, limit: 1000 })) as Window;
  const now = (await reference(ben, "big")).rows.map((r) => r.id);
  assert.ok(!now.includes(moved.id));
  assert.equal(after.total, now.length);
  assert.deepEqual(after.rows.map((r) => r.id), now.slice(20));

  // Taken away meanwhile, a record is in no window, even of a kept list.
  await windowRows(ben, pid, { view: "big", offset: 0, limit: 20 });
  const hidden = (await one<{ id: string }>(`SELECT id FROM rows WHERE id IN ${sql.jsonValues()} AND created_by=? AND access='inherit' LIMIT 1`, JSON.stringify(now.slice(20)), ana.id))!.id;
  await run("UPDATE rows SET access='private' WHERE id=?", hidden);
  const later = (await windowRows(ben, pid, { view: "big", offset: 20, limit: 1000 })) as Window;
  assert.ok(!later.rows.some((r) => r.id === hidden));
});
