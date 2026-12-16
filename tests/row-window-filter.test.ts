// A large database's window after a change of the view's filter (#1169):
// the window the browser has was loaded for the view as it was. Filtered
// in the browser it shows only the matches among the records it happens to
// have (one of 350), while the server counts all of them – so a window
// loaded for other filters, sorts, a manual order or footer calculations is
// not the view's (windowSpec()/windowState(), modules/databases/ui/row-window.ts
// loads the view's new result from the server), and a newer version of the
// database (the view stored) loads it anew.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Field, Row, View } from "../modules/shared/types";
const { queryRows } = await import("../modules/database-model/database");
const { windowSpec, windowState } = await import("../modules/database-model/ui/page-rows");

const fields: Field[] = [
  { id: "title", name: "Bestellung", type: "text" },
  { id: "customer", name: "Kunde", type: "text" },
  { id: "amount", name: "Betrag", type: "number" },
];
const base: View = { id: "all", name: "Alle", type: "table", filters: [], sorts: [] };
const filtered: View = {
  ...base,
  filterGroup: { kind: "group", join: "and", rules: [{ kind: "condition", field: "customer", op: "contains", value: "Müller" }] },
};

// 65,000 orders; every 186th for a "Müller" (350 of them), one of them
// among the first 200 – the first window.
const COUNT = 65_000;
const records: Row[] = Array.from({ length: COUNT }, (_, i) => ({
  id: `r${i}`,
  page_id: "p",
  position: i,
  version: 1,
  created_at: "",
  updated_at: "",
  created_by: "",
  updated_by: "",
  cells: { title: `Bestellung ${i}`, customer: i % 186 === 50 ? `Hans Müller ${i}` : `Kunde ${i}`, amount: i % 100 },
}));
const WINDOW = 200;

test("a window filtered in the browser shows a fraction of the view's records", () => {
  // What the server gives for the filtered view (modules/api/row-window.ts gives
  // exactly what queryRows() over every record gives).
  const all = queryRows(records, fields, filtered);
  assert.equal(all.length, 350);
  // The window loaded before the filter: its matches alone.
  const window = queryRows(records, fields, base).slice(0, WINDOW);
  assert.equal(queryRows(window, fields, filtered).length, 1);
});

test("a window loaded for other filters, sorts or footer is not the view's", () => {
  const spec = windowSpec(base);
  assert.equal(windowSpec({ ...base }), spec, "the same view, the same print");
  assert.notEqual(windowSpec(filtered), spec, "a filter");
  assert.notEqual(windowSpec({ ...filtered, filterGroup: { ...filtered.filterGroup!, rules: [{ kind: "condition", field: "customer", op: "contains", value: "Meier" }] } }), windowSpec(filtered), "another value");
  assert.notEqual(windowSpec({ ...base, filters: [{ field: "amount", op: "gt", value: "5" }] }), spec, "a simple filter");
  assert.notEqual(windowSpec({ ...base, sorts: [{ field: "amount", direction: "desc" }] }), spec, "a sort");
  assert.notEqual(windowSpec({ ...base, rowOrder: records.slice(0, 5000).map((r) => r.id) }), spec, "a manual order");
  assert.notEqual(windowSpec({ ...base, calculations: { amount: "average" } }), spec, "the footer");
  // What the server does not read: no new window.
  const renamed: View = { ...base, name: "Umbenannt", fieldOrder: ["amount", "title"] };
  assert.equal(windowSpec(renamed), spec);
  // A manual order of every record still gives a short print.
  assert.ok(windowSpec({ ...base, rowOrder: records.map((r) => r.id) }).length < 40);

  const cursor = "12.abcdefghijklmnop";
  const loaded = { viewId: "all", query: "", searchIn: "", all: false, total: COUNT, cursor, spec, version: 4 };
  const want = { viewId: "all", query: "", searchIn: "", all: false, spec, version: 4 };
  assert.deepEqual(windowState(loaded, want, cursor), { sameView: true, current: true, usable: true, fresh: true });
  // The filter changed: the window is not shown, the view loads its result.
  assert.deepEqual(windowState(loaded, { ...want, spec: windowSpec(filtered) }, cursor), { sameView: false, current: false, usable: false, fresh: false });
  // The database's new version (the view stored): loaded anew, shown meanwhile.
  assert.deepEqual(windowState(loaded, { ...want, version: 5 }, cursor), { sameView: true, current: true, usable: true, fresh: false });
  // The records changed: as before.
  assert.deepEqual(windowState(loaded, want, "13.abcdefghijklmnop"), { sameView: true, current: true, usable: true, fresh: false });
  // Every record (the other views): the filter is the browser's.
  const every = { viewId: "", query: "", searchIn: "", all: true, total: COUNT, cursor, spec: "", version: 0 };
  assert.deepEqual(windowState(every, { viewId: "", query: "", searchIn: "", all: true, spec: "", version: 0 }, cursor), { sameView: true, current: true, usable: true, fresh: true });
  // A window kept from before this version (no print): loaded anew.
  const { spec: _s, version: _v, ...old } = loaded;
  assert.equal(windowState(old, want, cursor).current, false);
});

test("a table in pages: another page of the view stays shown, a page for other filters never", () => {
  const cursor = "12.abcdefghijklmnop";
  const spec = windowSpec(base);
  const want = { viewId: "all", query: "", searchIn: "", all: false, spec, version: 4, offset: 50, size: 50 };
  const loaded = { ...want, total: COUNT, cursor };
  assert.deepEqual(windowState(loaded, want, cursor), { sameView: true, current: true, usable: true, fresh: true });
  // The next page: loaded, the one shown stays until it arrives.
  assert.deepEqual(windowState(loaded, { ...want, offset: 100 }, cursor), { sameView: true, current: false, usable: true, fresh: false });
  // The filter changed: no page of the old result is shown, not even this one.
  for (const offset of [50, 0]) assert.deepEqual(windowState(loaded, { ...want, spec: windowSpec(filtered), offset }, cursor), { sameView: false, current: false, usable: false, fresh: false });
  // The view stored anew: the same page loaded again, shown meanwhile.
  assert.deepEqual(windowState(loaded, { ...want, version: 5 }, cursor), { sameView: true, current: true, usable: true, fresh: false });
  // A growing window is not a page, nor the other way round.
  const { offset: _o, size: _z, ...window } = want;
  assert.equal(windowState({ ...window, total: COUNT, cursor }, want, cursor).current, false);
  assert.equal(windowState(loaded, window, cursor).usable, false);
});
