// The system's undo gestures on iPhone and iPad in whiteboards (#1465,
// modules/ui/system-undo.ts): the input types, the native operations and the
// mirror that keeps a gesture available whenever the board has a step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MIRROR_LIMIT, applyOp, historyAction, isUndoSink, reconcile, type Mirror } from "../modules/ui/system-undo";

const run = (have: Mirror, board: Mirror) => reconcile(have, board).reduce(applyOp, have);

test("the gesture's input types map to the board's undo and redo", () => {
  assert.equal(historyAction("historyUndo"), "undo");
  assert.equal(historyAction("historyRedo"), "redo");
  for (const other of ["insertText", "insertFromPaste", "deleteContentBackward", ""]) assert.equal(historyAction(other), null);
});

test("native operations: an insert clears redo, undo and redo move one step", () => {
  assert.deepEqual(applyOp({ undo: 2, redo: 3 }, "insert"), { undo: 3, redo: 0 });
  assert.deepEqual(applyOp({ undo: 2, redo: 0 }, "undo"), { undo: 1, redo: 1 });
  assert.deepEqual(applyOp({ undo: 0, redo: 1 }, "undo"), { undo: 0, redo: 1 });
  assert.deepEqual(applyOp({ undo: 1, redo: 1 }, "redo"), { undo: 2, redo: 0 });
});

test("reconcile: as few native operations as possible", () => {
  // A new board step: one insert.
  assert.deepEqual(reconcile({ undo: 0, redo: 0 }, { undo: 1, redo: 0 }), ["insert"]);
  // In step already: nothing.
  assert.deepEqual(reconcile({ undo: 2, redo: 1 }, { undo: 2, redo: 1 }), []);
  // Undone by button or key: one native undo.
  assert.deepEqual(reconcile({ undo: 3, redo: 0 }, { undo: 2, redo: 1 }), ["undo"]);
  // Redone by button, or a new step after undoing (the same sizes): one
  // insert, which also clears native redo.
  assert.deepEqual(reconcile({ undo: 2, redo: 1 }, { undo: 3, redo: 0 }), ["insert"]);
  // Redone by button with more left to redo: one native redo.
  assert.deepEqual(reconcile({ undo: 2, redo: 2 }, { undo: 3, redo: 1 }), ["redo"]);
  assert.deepEqual(reconcile({ undo: 5, redo: 2 }, { undo: 3, redo: 0 }), ["insert"]);
  // Extra native undo steps are left alone.
  assert.deepEqual(reconcile({ undo: 5, redo: 0 }, { undo: 3, redo: 0 }), []);
  // Missing redo with too few undo steps: built anew.
  assert.deepEqual(reconcile({ undo: 0, redo: 0 }, { undo: 1, redo: 2 }), ["insert", "insert", "insert", "undo", "undo"]);
});

test("reconcile: limited to the mirrored steps", () => {
  const ops = reconcile({ undo: 0, redo: 0 }, { undo: 1000, redo: 0 });
  assert.equal(ops.length, MIRROR_LIMIT);
});

// Board and field side by side, in a random order of what people do: after
// each reconciliation every board step has a gesture, and no redo gesture is
// offered while the board has nothing to redo.
test("reconcile: gestures stay available for every board step", () => {
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let round = 0; round < 200; round++) {
    let board: Mirror = { undo: 0, redo: 0 };
    let field: Mirror = { undo: 0, redo: 0 };
    for (let step = 0; step < 60; step++) {
      const r = random();
      if (r < 0.4) board = { undo: board.undo + 1, redo: 0 };
      else if (r < 0.55 && board.undo) board = { undo: board.undo - 1, redo: board.redo + 1 };
      else if (r < 0.65 && board.redo) board = { undo: board.undo + 1, redo: board.redo - 1 };
      else if (r < 0.8 && field.undo) {
        // A gesture: the native step and the board's go together.
        field = applyOp(field, "undo");
        if (board.undo) board = { undo: board.undo - 1, redo: board.redo + 1 };
      } else if (r < 0.9 && field.redo) {
        field = applyOp(field, "redo");
        if (board.redo) board = { undo: board.undo + 1, redo: board.redo - 1 };
      }
      // Reconciled only now and then (the field had no focus otherwise).
      if (random() < 0.6) {
        field = run(field, board);
        assert.ok(field.undo >= board.undo, `undo ${JSON.stringify({ field, board })}`);
        assert.ok(field.redo >= board.redo, `redo ${JSON.stringify({ field, board })}`);
        if (!board.redo) assert.equal(field.redo, 0);
      }
    }
  }
});

test("the field is told apart from text fields by its attribute", () => {
  assert.equal(isUndoSink(null), false);
  assert.equal(isUndoSink(undefined), false);
});
