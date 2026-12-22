// Rollups and progress look records up by id once per list of records
// (modules/database-model/database.ts recordIndex, modules/database-model/subtasks.ts childrenOf) instead of
// scanning all of them for every record: the same values as before, in the
// related database's order, and linear in the number of records.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computedCells } from "../modules/database-model/database";
import { subtaskProgress } from "../modules/database-model/subtasks";
import type { Field, Row } from "../modules/shared/types";

const row = (id: string, page: string, cells: Row["cells"], position = 0): Row =>
  ({ id, page_id: page, cells, position, version: 1, created_at: "", updated_at: "", created_by: "", updated_by: "" });

test("a rollup reads its linked records in the related database's order, each once", () => {
  const customers = [row("c1", "C", { name: "Ada", budget: 10 }), row("c2", "C", { name: "Ben", budget: 20 }), row("c3", "C", { name: "Cleo", budget: 30 })];
  const schemas = { C: [{ id: "name", name: "Name", type: "text" }, { id: "budget", name: "Budget", type: "number" }] } satisfies Record<string, Field[]>;
  const fields: Field[] = [
    { id: "customers", name: "Kunden", type: "relation", relationPage: "C" },
    { id: "names", name: "Namen", type: "rollup", relationField: "customers", rollupField: "name", aggregate: "show_original" },
    { id: "sum", name: "Summe", type: "rollup", relationField: "customers", rollupField: "budget", aggregate: "sum" },
    { id: "n", name: "Anzahl", type: "rollup", relationField: "customers", aggregate: "count" },
  ];
  // Linked in another order, one twice, one that no longer exists.
  const deal = row("d1", "D", { customers: ["c3", "c1", "gone", "c3"] });
  const cells = computedCells(deal, fields, { C: customers }, schemas);
  assert.deepEqual(cells.names, computedCells(row("d2", "D", { customers: ["c1", "c3"] }), fields, { C: customers }, schemas).names);
  assert.equal(cells.sum, 40);
  assert.equal(cells.n, 2);
  // A new list of the related records (a record changed) is read anew.
  const changed = [customers[0], row("c2", "C", { name: "Ben", budget: 20 }), row("c3", "C", { name: "Cleo", budget: 99 })];
  assert.equal(computedCells(deal, fields, { C: changed }, schemas).sum, 109);
});

test("progress over thousands of records stays linear and right", () => {
  const field: Field = { id: "progress", name: "Fortschritt", type: "progress", parentField: "parent", doneField: "done" };
  const rows: Row[] = [];
  for (let p = 0; p < 500; p++) {
    rows.push(row(`p${p}`, "T", { done: false }));
    for (let c = 0; c < 9; c++) rows.push(row(`p${p}c${c}`, "T", { parent: [`p${p}`], done: c < 3 }));
  }
  const start = performance.now();
  const values = rows.map((r) => subtaskProgress(r, field, rows));
  const ms = performance.now() - start;
  assert.equal(values[0], 3 / 9);
  assert.equal(values[1], null);
  // Was 3.4 s for 5,000 records (a new child map per record).
  assert.ok(ms < 1000, `${ms} ms`);
  // Another list (a child marked done) gives the new share.
  const next = rows.map((r) => (r.id === "p0c5" ? row("p0c5", "T", { parent: ["p0"], done: true }) : r));
  assert.equal(subtaskProgress(rows[0], field, next), 4 / 9);
});

test("a rollup over many related records stays linear", () => {
  const related = Array.from({ length: 2000 }, (_, i) => row(`c${i}`, "C", { budget: i }, i));
  const schemas = { C: [{ id: "budget", name: "Budget", type: "number" }] } satisfies Record<string, Field[]>;
  const fields: Field[] = [
    { id: "customer", name: "Kunde", type: "relation", relationPage: "C" },
    { id: "budget", name: "Budget", type: "rollup", relationField: "customer", rollupField: "budget", aggregate: "sum" },
  ];
  const deals = Array.from({ length: 20000 }, (_, i) => row(`d${i}`, "D", { customer: [`c${i % 2000}`] }));
  const start = performance.now();
  const sums = deals.map((d) => computedCells(d, fields, { C: related }, schemas).budget);
  const ms = performance.now() - start;
  assert.equal(sums[1999], 1999);
  assert.equal(sums[2001], 1);
  assert.ok(ms < 3000, `${ms} ms`);
});
