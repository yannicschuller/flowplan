import { test } from "node:test";
import assert from "node:assert/strict";
import { fitColumnWidth, headerMenuOptions, sortByColumn } from "../modules/databases/column-fit";
import { COLUMN_MAX, COLUMN_MIN } from "../modules/databases/column-widths";

// The menu of a table column's header (#796).

test("fit to content: the widest content plus padding, within the drag's limits", () => {
  assert.equal(fitColumnWidth(100), 120);
  assert.equal(fitColumnWidth(100.2), 121);
  // The title's "open" mark appears on hover: room for it.
  assert.equal(fitColumnWidth(100, true), 140);
  assert.equal(fitColumnWidth(10), COLUMN_MIN);
  assert.equal(fitColumnWidth(0), COLUMN_MIN);
  assert.equal(fitColumnWidth(Number.NaN), COLUMN_MIN);
  assert.equal(fitColumnWidth(5000), COLUMN_MAX);
});

test("the header menu offers only what the other controls allow", () => {
  // Someone who may change the view and the properties: everything.
  assert.deepEqual(headerMenuOptions({ fieldChanges: true, viewEditable: true, canHide: true }), { edit: true, sort: true, filter: true, hide: true, fit: true, freeze: true });
  // The title column is never hidden.
  assert.equal(headerMenuOptions({ fieldChanges: true, viewEditable: true, canHide: false }).hide, false);
  // A linked or embedded database: the view yes, the properties in the source.
  assert.deepEqual(headerMenuOptions({ fieldChanges: false, viewEditable: true, canHide: true }), { edit: false, sort: true, filter: true, hide: true, fit: true, freeze: true });
  // The properties without the view (a locked view).
  assert.deepEqual(headerMenuOptions({ fieldChanges: true, viewEditable: false, canHide: true }), { edit: true, sort: false, filter: false, hide: false, fit: false, freeze: false });
  assert.deepEqual(headerMenuOptions({ fieldChanges: false, viewEditable: false, canHide: true }), { edit: false, sort: false, filter: false, hide: false, fit: false, freeze: false });
});

test("sorting by a column makes it the first rule and keeps the others", () => {
  assert.deepEqual(sortByColumn([], "a", "asc"), [{ field: "a", direction: "asc" }]);
  assert.deepEqual(
    sortByColumn(
      [
        { field: "b", direction: "desc" },
        { field: "a", direction: "asc" },
      ],
      "a",
      "desc",
    ),
    [
      { field: "a", direction: "desc" },
      { field: "b", direction: "desc" },
    ],
  );
  const many = Array.from({ length: 20 }, (_, i) => ({ field: `f${i}`, direction: "asc" as const }));
  const sorted = sortByColumn(many, "new", "asc");
  assert.equal(sorted.length, 20);
  assert.equal(sorted[0].field, "new");
});
