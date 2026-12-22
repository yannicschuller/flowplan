// queryRows()' cache (modules/database-model/database.ts QueryCache) across edits: the view
// passes its own records again as related[its page] in a new object with
// every change. The computed cells of unchanged records are kept – unless
// something reads other records of the database (a relation to itself, a
// progress property) – and never outlive a change of what they read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createQueryCache, queryRows } from "../modules/database-model/database";
import type { Field, Row, View } from "../modules/shared/types";

const row = (id: string, page: string, cells: Row["cells"], position: number, version = 1): Row =>
  ({ id, page_id: page, cells, position, version, created_at: "", updated_at: "", created_by: "", updated_by: "" });
const view: View = { id: "v", name: "v", type: "table", filters: [], sorts: [] };
const now = new Date(0);
const cellsOf = (shown: Row[], id: string) => shown.find((r) => r.id === id)!.cells;

test("an edit keeps the other records' computed cells and computes the edited one anew", () => {
  const fields: Field[] = [
    { id: "amount", name: "Betrag", type: "number" },
    { id: "net", name: "Netto", type: "formula", formula: "Betrag * 2" },
    { id: "customer", name: "Kunde", type: "relation", relationPage: "C" },
    { id: "budget", name: "Budget", type: "rollup", relationField: "customer", rollupField: "budget", aggregate: "sum" },
  ];
  const customers = [row("c1", "C", { budget: 10 }, 0), row("c2", "C", { budget: 20 }, 1)];
  const schemas = { C: [{ id: "budget", name: "Budget", type: "number" }] } satisfies Record<string, Field[]>;
  const deals = [row("d1", "D", { amount: 1, customer: ["c1"] }, 0), row("d2", "D", { amount: 2, customer: ["c2"] }, 1)];
  const cache = createQueryCache();
  const first = queryRows(deals, fields, view, "", { C: customers, D: deals }, schemas, now, {}, cache);
  assert.equal(cellsOf(first, "d1").net, 2);
  // d2 edited: a new list of records, a new related object.
  const edited = [deals[0], row("d2", "D", { amount: 5, customer: ["c1"] }, 1, 2)];
  const second = queryRows(edited, fields, view, "", { C: customers, D: edited }, schemas, now, {}, cache);
  assert.equal(cellsOf(second, "d2").net, 10);
  assert.equal(cellsOf(second, "d2").budget, 10);
  // d1 kept its computed cells (the same object as before).
  assert.equal(cellsOf(second, "d1"), cellsOf(first, "d1"));
  // A related record changed: the rollups are computed anew.
  const changed = [row("c1", "C", { budget: 99 }, 0), customers[1]];
  const third = queryRows(edited, fields, view, "", { C: changed, D: edited }, schemas, now, {}, cache);
  assert.equal(cellsOf(third, "d1").budget, 99);
  assert.equal(cellsOf(third, "d2").budget, 99);
});

test("a rollup over a relation to the own database follows the other records", () => {
  const fields: Field[] = [
    { id: "hours", name: "Stunden", type: "number" },
    { id: "parts", name: "Teile", type: "relation", relationPage: "T" },
    { id: "sum", name: "Summe", type: "rollup", relationField: "parts", rollupField: "hours", aggregate: "sum" },
  ];
  const schemas = { T: fields };
  const tasks = [row("a", "T", { hours: 1, parts: ["b"] }, 0), row("b", "T", { hours: 2 }, 1)];
  const cache = createQueryCache();
  assert.equal(cellsOf(queryRows(tasks, fields, view, "", { T: tasks }, schemas, now, {}, cache), "a").sum, 2);
  // Only b changed; a's rollup reads b.
  const edited = [tasks[0], row("b", "T", { hours: 7 }, 1, 2)];
  assert.equal(cellsOf(queryRows(edited, fields, view, "", { T: edited }, schemas, now, {}, cache), "a").sum, 7);
});

test("progress follows a child ticked off", () => {
  const fields: Field[] = [
    { id: "parent", name: "Über", type: "relation", relationPage: "T", parent: true },
    { id: "done", name: "Erledigt", type: "checkbox" },
    { id: "progress", name: "Fortschritt", type: "progress", parentField: "parent", doneField: "done" },
  ];
  const tasks = [row("p", "T", {}, 0), row("c1", "T", { parent: ["p"], done: false }, 1), row("c2", "T", { parent: ["p"], done: true }, 2)];
  const cache = createQueryCache();
  assert.equal(cellsOf(queryRows(tasks, fields, view, "", { T: tasks }, {}, now, {}, cache), "p").progress, 0.5);
  const edited = [tasks[0], row("c1", "T", { parent: ["p"], done: true }, 1, 2), tasks[2]];
  assert.equal(cellsOf(queryRows(edited, fields, view, "", { T: edited }, {}, now, {}, cache), "p").progress, 1);
});
