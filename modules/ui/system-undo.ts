// The system's undo and redo on iPhone and iPad (#1465): three fingers
// (tap, swipe), shaking, the undo key of the iPad keyboard. iOS hands them
// only to a focused text field, and only while the web view's own undo
// stack (WebKit's, shared by every field of the page) has a step to undo or
// redo – a canvas never gets them. A whiteboard therefore keeps an invisible
// field focused (modules/whiteboards/ui/system-undo.tsx) whose native stack
// mirrors the board's: one native step per board step, made with
// execCommand("insertText"), moved with execCommand("undo"/"redo") when the
// board undoes by button or key. A gesture undoes one native step (the field
// gets beforeinput "historyUndo") and the board one of its own.
//
// Pure, for the tests: which native operations bring the mirror (what was
// done to the field so far) to the board's stack sizes.

// The field: excluded wherever a focused text field means "typing" (the
// app's shortcuts, the phone's keyboard button, the board's keys).
export const UNDO_SINK_ATTR = "data-undo-sink";
export const isUndoSink = (el: EventTarget | null | undefined) =>
  typeof Element !== "undefined" && el instanceof Element && el.hasAttribute(UNDO_SINK_ATTR);

export const TEXT_FIELD = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
// Whether the field may take the focus from where it is now: nowhere (the
// page, the board itself) or a button of the board – never from a text
// field, a dialog, a menu or a list, or from outside the board.
export function focusFree(focus: Element | null, board: Element) {
  if (!focus || focus === document.body || focus === board) return true;
  if (!board.contains(focus) || isUndoSink(focus)) return false;
  return !focus.closest(TEXT_FIELD) && !focus.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
}

// At most this many steps are mirrored each way: a gesture past them simply
// says there is nothing more to undo.
export const MIRROR_LIMIT = 100;

export type Mirror = { undo: number; redo: number };
export type NativeOp = "insert" | "undo" | "redo";

// The gesture's input types, mapped to the board's operation.
export function historyAction(inputType: string): "undo" | "redo" | null {
  if (inputType === "historyUndo") return "undo";
  if (inputType === "historyRedo") return "redo";
  return null;
}

// What one native operation does to the mirror.
export function applyOp(m: Mirror, op: NativeOp): Mirror {
  if (op === "insert") return { undo: m.undo + 1, redo: 0 };
  if (op === "undo") return m.undo > 0 ? { undo: m.undo - 1, redo: m.redo + 1 } : m;
  return m.redo > 0 ? { undo: m.undo + 1, redo: m.redo - 1 } : m;
}

// The operations from `have` to at least `want` (the board's undo and redo
// stack sizes). Extra native steps are harmless – a gesture on one finds the
// board's stack empty and changes nothing –, missing ones would leave a
// gesture without effect, so only shortfalls are mended, with as few
// operations as possible.
export function reconcile(have: Mirror, board: Mirror): NativeOp[] {
  const want = { undo: Math.min(board.undo, MIRROR_LIMIT), redo: Math.min(board.redo, MIRROR_LIMIT) };
  const ops: NativeOp[] = [];
  const repeat = (op: NativeOp, n: number) => {
    for (let i = 0; i < n; i++) ops.push(op);
  };
  // Nothing to redo on the board: a fresh step also clears native redo
  // (which would otherwise offer a redo that does nothing).
  if (want.redo === 0) {
    if (have.undo < want.undo) repeat("insert", want.undo - have.undo);
    else if (have.redo > 0) ops.push("insert");
    return ops;
  }
  // Redo steps come only from undoing native ones.
  if (have.redo < want.redo) {
    const k = want.redo - have.redo;
    if (have.undo - k >= want.undo) {
      repeat("undo", k);
      return ops;
    }
  } else if (have.undo >= want.undo) return ops;
  else {
    // Spare native redo steps make up for missing undo steps.
    const k = Math.min(have.redo - want.redo, want.undo - have.undo);
    if (have.undo + k >= want.undo) {
      repeat("redo", k);
      return ops;
    }
  }
  // Built anew on top: fresh steps for both stacks, then undo the redo part.
  repeat("insert", Math.max(1, want.undo + want.redo - have.undo));
  repeat("undo", want.redo);
  return ops;
}
