// #777: a drag samples the pointer on every event, but hit-tests, tells
// the caller (onMove) and moves its copy at most once per animation frame;
// the release flushes a frame still waiting, so the caller has seen the
// last position before onDrop. In a small DOM with hand-run frames.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { frameBatch, startPointerDrag, type DragPoint } from "../components/pointer-drag";

// Animation frames that run only when the test says so.
function fakeFrames() {
  let next = 1;
  const queue = new Map<number, () => void>();
  return {
    schedule: (callback: () => void) => {
      const id = next++;
      queue.set(id, callback);
      return id;
    },
    unschedule: (id: number) => void queue.delete(id),
    run() {
      const due = [...queue.values()];
      queue.clear();
      for (const callback of due) callback();
    },
    get size() {
      return queue.size;
    },
  };
}

test("frameBatch: one run per frame however often it is asked, a flush runs a waiting one at once", () => {
  const frames = fakeFrames();
  let runs = 0;
  const batch = frameBatch(() => runs++, frames.schedule, frames.unschedule);
  for (let i = 0; i < 20; i++) batch.request();
  assert.equal(frames.size, 1);
  assert.equal(runs, 0);
  frames.run();
  assert.equal(runs, 1);
  frames.run();
  assert.equal(runs, 1, "no request, no run");
  batch.request();
  batch.flush();
  assert.equal(runs, 2);
  assert.equal(frames.size, 0, "the flushed frame is gone");
  batch.flush();
  assert.equal(runs, 2, "nothing waiting, nothing to flush");
  batch.request();
  batch.cancel();
  frames.run();
  assert.equal(runs, 2);
  assert.equal(batch.pending, false);
});

function dom() {
  const window = new Window({ width: 800, height: 600 });
  const frames = fakeFrames();
  const g = globalThis as Record<string, unknown>;
  const saved = Object.fromEntries(
    ["window", "document", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "HTMLElement", "HTMLTableRowElement", "HTMLTableCellElement"].map((k) => [k, g[k]]),
  );
  Object.assign(g, {
    window,
    document: window.document,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: frames.schedule,
    cancelAnimationFrame: frames.unschedule,
    HTMLElement: window.HTMLElement,
    HTMLTableRowElement: window.HTMLTableRowElement,
    HTMLTableCellElement: window.HTMLTableCellElement,
  });
  const handle = window.document.createElement("button");
  const card = window.document.createElement("div");
  card.appendChild(handle);
  window.document.body.appendChild(card);
  let hits = 0;
  (window.document as unknown as { elementFromPoint: () => unknown }).elementFromPoint = () => {
    hits++;
    return card;
  };
  const pointer = (type: string, x: number, y: number) =>
    window.dispatchEvent(new window.PointerEvent(type, { pointerId: 1, pointerType: "mouse", clientX: x, clientY: y, cancelable: true }));
  return {
    window,
    frames,
    handle,
    card,
    pointer,
    hits: () => hits,
    restore: () => {
      Object.assign(g, saved);
      void window.happyDOM.close();
    },
  };
}

test("startPointerDrag: onMove and the copy's transform at most once per frame, with the latest point", () => {
  const d = dom();
  try {
    const moves: DragPoint[] = [];
    let dropped: DragPoint | null = null;
    startPointerDrag(
      { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, button: 0, altKey: false, currentTarget: d.handle as unknown as EventTarget },
      { preview: d.card as unknown as HTMLElement, onMove: (p) => moves.push(p), onDrop: (p) => (dropped = p) },
    );
    // Past the threshold: the drag starts and hears of its first point.
    d.pointer("pointermove", 110, 100);
    assert.equal(moves.length, 1);
    const preview = d.window.document.querySelector(".pointer-drag-preview") as unknown as HTMLElement;
    assert.ok(preview, "a copy follows the pointer");
    const placed = preview.style.transform;
    // A burst of events within one frame: nothing measured, nothing told.
    const hitsBefore = d.hits();
    for (let i = 1; i <= 8; i++) d.pointer("pointermove", 110 + i * 10, 100 + i * 5);
    assert.equal(moves.length, 1);
    assert.equal(d.hits(), hitsBefore, "no hit test per event");
    assert.equal(preview.style.transform, placed, "the copy moves with the frame");
    d.frames.run();
    assert.equal(moves.length, 2, "one onMove for the frame");
    assert.deepEqual([moves[1].x, moves[1].y], [190, 140], "with the latest point");
    assert.notEqual(preview.style.transform, placed);
    // A frame without a new point tells nothing.
    d.frames.run();
    assert.equal(moves.length, 2);
    // Ten frames of moves: ten onMoves at most.
    for (let f = 0; f < 10; f++) {
      for (let i = 0; i < 3; i++) d.pointer("pointermove", 200 + f * 10 + i, 150);
      d.frames.run();
    }
    assert.equal(moves.length, 12);
    assert.equal(dropped, null);
    // The drag ends here, or its hold on the cursor stays for the next test.
    d.window.dispatchEvent(new d.window.KeyboardEvent("keydown", { key: "Escape" }));
  } finally {
    d.restore();
  }
});

test("startPointerDrag: the release flushes the waiting frame before onDrop", () => {
  const d = dom();
  try {
    const log: string[] = [];
    startPointerDrag(
      { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, button: 0, altKey: false, currentTarget: d.handle as unknown as EventTarget },
      {
        onMove: (p) => log.push(`move ${p.x},${p.y}`),
        // Notices still let the pointer through here (html.pointer-dragging, #1704).
        onDrop: (p) => log.push(`drop ${p.x},${p.y}${document.documentElement.classList.contains("pointer-dragging") ? "" : " too late"}`),
      },
    );
    d.pointer("pointermove", 110, 100);
    d.frames.run();
    d.pointer("pointermove", 150, 130);
    d.pointer("pointermove", 180, 160);
    // Let go before the frame came.
    d.pointer("pointerup", 180, 160);
    assert.deepEqual(log, ["move 110,100", "move 180,160", "drop 180,160"]);
    assert.equal(document.documentElement.classList.contains("pointer-dragging"), false);
    // Nothing runs after the drop.
    d.frames.run();
    assert.equal(log.length, 3);
  } finally {
    d.restore();
  }
});

test("startPointerDrag: Escape drops the waiting frame and cancels", () => {
  const d = dom();
  try {
    const log: string[] = [];
    startPointerDrag(
      { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, button: 0, altKey: false, currentTarget: d.handle as unknown as EventTarget },
      { onMove: () => log.push("move"), onDrop: () => log.push("drop"), onCancel: () => log.push("cancel") },
    );
    d.pointer("pointermove", 110, 100);
    d.pointer("pointermove", 150, 100);
    d.window.dispatchEvent(new d.window.KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    d.frames.run();
    assert.deepEqual(log, ["move", "cancel"]);
  } finally {
    d.restore();
  }
});
