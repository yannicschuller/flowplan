// A database drawn again with the same records (a dialog, the sidebar, a
// background refresh) neither filters and sorts them again nor groups them
// or adds up their columns (components/database-view.tsx).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mountDatabase, DATABASE_ID } from "./helpers/mount-database";
import type { Field, Row, View } from "../lib/types";

const { rowsSummary } = await import("../components/rows-summary");

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "amount", name: "Betrag", type: "number" },
  { id: "state", name: "Status", type: "select", options: ["Offen", "Fertig"] },
];
// Counts how often the records' values are taken up (queryRows copies each
// record) and how often one is read.
function counted(count: number) {
  const reads = { rows: 0, values: 0 };
  const rows = Array.from({ length: count }, (_, i) => {
    const cells = {
      title: `Nr. ${i}`,
      state: i % 2 ? "Offen" : "Fertig",
      get amount() {
        reads.values++;
        return i;
      },
    };
    return {
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, page_id: DATABASE_ID, position: i, number: i, version: 1, created_at: "2026-12-01 10:00:00", updated_at: "2026-12-01 10:00:00", created_by: "anna", updated_by: "anna",
      get cells() {
        reads.rows++;
        return cells;
      },
    } as unknown as Row;
  });
  return { rows, reads };
}
const text = (host: Element) => host.textContent!.replace(/\s+/g, " ");

for (const [name, view] of [
  ["a filtered and sorted table with a sum", { filters: [{ field: "state", op: "eq", value: "Offen" }], sorts: [{ field: "amount", direction: "desc" }], calculations: { amount: "sum" } }],
  ["a grouped table", { groupBy: "state", calculations: { amount: "sum" } }],
  ["a board", { type: "board", groupBy: "state" }],
] as [string, Partial<View>][])
  test(`${name} drawn again leaves its records alone`, async () => {
    const { rows, reads } = counted(40);
    const page = await mountDatabase({ fields, rows, view });
    const before = text(page.host);
    assert.match(before, /Nr\. 39/);
    reads.rows = reads.values = 0;
    await page.draw();
    assert.deepEqual(reads, { rows: 0, values: 0 });
    assert.equal(text(page.host), before);
    // One record changed: it is there, and the others are not copied twice.
    await page.draw({ rows: rows.map((r, i) => (i === 39 ? { ...r, version: 2, cells: { ...r.cells, title: "Neu benannt" } } : r)) });
    assert.match(text(page.host), /Neu benannt/);
    assert.doesNotMatch(text(page.host), /Nr\. 39/);
    await page.end();
  });

test("a column of the same records is added up once, per calculation", () => {
  const { rows, reads } = counted(20);
  const amount = fields[1];
  assert.equal(rowsSummary(amount, rows, "sum")!.value, 190);
  const once = reads.values;
  assert.ok(once >= 20);
  assert.equal(rowsSummary(amount, rows, "sum")!.value, 190);
  assert.equal(reads.values, once);
  assert.equal(rowsSummary(amount, rows, "max")!.value, 19);
  assert.equal(rowsSummary(amount, [...rows.slice(0, 3)], "sum")!.value, 3);
});
