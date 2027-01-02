// The records a bulk action takes (lib/chosen-records.ts): all that were
// chosen, loaded or not, and never another one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chosenRecords } from "../lib/chosen-records";

const loaded = [
  { id: "a", version: 4 },
  { id: "b", version: 1 },
  { id: "c", version: 1 },
];

test("a selection beyond the loaded records is taken whole, with the versions known", () => {
  const selection = new Map([["a", 3], ["b", 1], ["x", 7], ["y", 2]]);
  assert.deepEqual(chosenRecords([...selection.keys()], loaded, selection), [
    // Changed since it was selected: as it stands on screen.
    { id: "a", version: 4 },
    { id: "b", version: 1 },
    { id: "x", version: 7 },
    { id: "y", version: 2 },
  ]);
});

test("a record neither loaded nor selected is left out, and none counts twice", () => {
  assert.deepEqual(chosenRecords(["a", "a", "z"], loaded, new Map([["b", 1]])), [{ id: "a", version: 4 }]);
});

test("with every record loaded, one that is gone does not hold up the others", () => {
  assert.deepEqual(chosenRecords(["b", "x"], loaded, null), [{ id: "b", version: 1 }]);
});
