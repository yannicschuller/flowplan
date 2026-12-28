// Values of a record the server failed to save (components/refused-values.ts):
// they stand in a message that stays, all of them, until they went through.
import test from "node:test";
import assert from "node:assert/strict";
import { createRefusedValues } from "../components/refused-values";
import { currentToast, dismissToast, showToast } from "../components/toast";

const make = () => {
  const sent: Record<string, unknown>[] = [];
  const values = createRefusedValues();
  values.context = { retry: (b) => void sent.push(b), describe: (cells) => Object.entries(cells).map(([k, v]) => `${k}: ${v}`).join(" · ") };
  return { values, sent };
};
const change = (rowId: string, cells: Record<string, unknown>) => ({ action: "row.update", rowId, version: 3, base: { title: "alt" }, cells });

test("what was typed stays in the message and is sent again, all of it", () => {
  const { values, sent } = make();
  values.keep(change("r1", { title: "Neuer Titel" }), "boom");
  values.keep(change("r1", { price: 12 }), "boom");
  values.keep(change("r2", { title: "Zwei" }), "boom");
  assert.match(currentToast()!.detail!, /title: Neuer Titel · price: 12 · title: Zwei/);
  assert.equal(currentToast()!.stays, true);
  // Another message covers it only for a while.
  const other = showToast({ text: "Kopiert" });
  dismissToast(other);
  assert.ok(values.visible());
  currentToast()!.action!.run();
  assert.deepEqual(sent, [
    { action: "row.update", rowId: "r1", cells: { title: "Neuer Titel", price: 12 } },
    { action: "row.update", rowId: "r2", cells: { title: "Zwei" } },
  ]);
  assert.deepEqual(values.waiting(), []);
  dismissToast();
});

test("a value saved meanwhile is not tried again", () => {
  const { values } = make();
  values.keep(change("r1", { title: "Eins", price: 1 }), "boom");
  values.sent(change("r1", { title: "Anders" }));
  assert.deepEqual(values.waiting().map((b) => b.cells), [{ price: 1 }]);
  values.sent(change("r1", { price: 2 }));
  assert.deepEqual(values.waiting(), []);
  assert.equal(values.visible(), false);
});
