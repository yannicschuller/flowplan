// Previous / next record and "Zurück zu …" of an open record (#1200,
// modules/databases/record-step.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cameFrom, recordPosition, recordStepOf } from "../modules/databases/record-step";

const DB = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("the neighbours in the view's order; disabled at the ends", () => {
  assert.deepEqual(recordPosition(["a", "b", "c"], "b"), { index: 1, total: 3, previous: "a", next: "c" });
  assert.deepEqual(recordPosition(["a", "b", "c"], "a"), { index: 0, total: 3, previous: null, next: "b" });
  assert.deepEqual(recordPosition(["a", "b", "c"], "c"), { index: 2, total: 3, previous: "b", next: null });
  // A record in two groups counts once, at its first place.
  assert.deepEqual(recordPosition(["a", "b", "a", "c"], "c"), { index: 2, total: 3, previous: "b", next: null });
  assert.equal(recordPosition(["a", "b"], "x"), null);
});

test("a record that left the order keeps the neighbours of its last place", () => {
  // "b" was at 1 and was filtered out: "a" before, "c" (now at 1) after.
  assert.deepEqual(recordPosition(["a", "c", "d"], "b", { id: "b", index: 1 }), { index: 1, total: 3, previous: "a", next: "c" });
  // It was the last one.
  assert.deepEqual(recordPosition(["a", "c"], "d", { id: "d", index: 2 }), { index: 2, total: 2, previous: "c", next: null });
  // Another record's place does not count.
  assert.equal(recordPosition(["a", "c"], "b", { id: "x", index: 1 }), null);
});

test("Alt+↑ / Alt+↓ and K / J; nothing with other modifiers", () => {
  const key = (key: string, mods: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; isComposing: boolean }> = {}) =>
    recordStepOf({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });
  assert.equal(key("ArrowUp", { altKey: true }), -1);
  assert.equal(key("ArrowDown", { altKey: true }), 1);
  assert.equal(key("k"), -1);
  assert.equal(key("j"), 1);
  // Caps lock.
  assert.equal(key("K"), -1);
  assert.equal(key("ArrowUp"), null);
  assert.equal(key("j", { shiftKey: true }), null);
  assert.equal(key("k", { ctrlKey: true }), null);
  assert.equal(key("ArrowDown", { altKey: true, metaKey: true }), null);
  assert.equal(key("j", { altKey: true }), null);
  assert.equal(key("j", { isComposing: true }), null);
});

test("back to the place the record was opened from, not to its own database", () => {
  const here = `page=${DB}&row=${A}`;
  const step = (hash: string) => ({ key: "k", hash, delta: -1 });
  // From a page that links it.
  assert.deepEqual(cameFrom({ current: here, back: [step(`page=${OTHER}`)] }, DB, A), step(`page=${OTHER}`));
  // From a screen (the inbox) or a record of another database.
  assert.deepEqual(cameFrom({ current: here, back: [step("inbox")] }, DB, A), step("inbox"));
  assert.deepEqual(cameFrom({ current: here, back: [step(`page=${OTHER}&row=${B}`)] }, DB, A), step(`page=${OTHER}&row=${B}`));
  // From its database's view, or another record of it: closing and the arrows.
  assert.equal(cameFrom({ current: here, back: [step(`page=${DB}`)] }, DB, A), null);
  assert.equal(cameFrom({ current: here, back: [step(`page=${DB}&row=${B}`)] }, DB, A), null);
  // Nothing before, or the current place is not this record.
  assert.equal(cameFrom({ current: here, back: [] }, DB, A), null);
  assert.equal(cameFrom({ current: `page=${DB}&row=${B}`, back: [step(`page=${OTHER}`)] }, DB, A), null);
  assert.equal(cameFrom({ current: null, back: [step(`page=${OTHER}`)] }, DB, A), null);
});
