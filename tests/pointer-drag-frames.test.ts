// #777: a drag samples the pointer on every event, but hit-tests, tells
// the caller (onMove) and moves its copy at most once per animation frame;
// the release flushes a frame still waiting, so the caller has seen the
// last position before onDrop. In a small DOM with happy-dom's frames.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { frameBatch, startPointerDrag, type DragPoint } from "../modules/ui/ui/pointer-drag";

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
    unschedule: (id: number) => {
      queue.delete(id);
      return undefined;
    },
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

const nextFrame = () => new Promise<void>((resolve) => setImmediate(resolve));

function dom() {
  const window = new Window({ width: 800, height: 600 });
  const keys = ["window", "document", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "HTMLElement", "HTMLTableRowElement", "HTMLTableCellElement"] as const;
  const saved = Object.fromEntries(keys.map((key) => [key, globalThis[key]] as const));
  const browser = {
    window,
    document: window.document,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    HTMLElement: window.HTMLElement,
    HTMLTableRowElement: window.HTMLTableRowElement,
    HTMLTableCellElement: window.HTMLTableCellElement,
  };
  for (const [key, value] of Object.entries(browser)) Object.assign(globalThis, { [key]: value });
  const handle = document.createElement("button");
  const card = document.createElement("div");
  card.appendChild(handle);
  document.body.appendChild(card);
  assert.ok(handle instanceof HTMLElement);
  assert.ok(card instanceof HTMLElement);
  let hits = 0;
  document.elementFromPoint = () => {
    hits++;
    return card;
  };
  const pointer = (type: string, x: number, y: number) =>
    window.dispatchEvent(new window.PointerEvent(type, { pointerId: 1, pointerType: "mouse", clientX: x, clientY: y, cancelable: true }));
  return {
    window,
    handle,
    card,
    pointer,
    hits: () => hits,
    restore: () => {
      Object.assign(globalThis, saved);
      window.happyDOM.close().catch((error) => {
        throw error;
      });
    },
  };
}

test("startPointerDrag: onMove and the copy's transform at most once per frame, with the latest point", async () => {
  const d = dom();
  try {
    const moves: DragPoint[] = [];
    let dropped: DragPoint | null = null;
    startPointerDrag(
      { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, button: 0, altKey: false, currentTarget: d.handle },
      { preview: d.card, onMove: (p) => moves.push(p), onDrop: (p) => (dropped = p) },
    );
    // Past the threshold: the drag starts and hears of its first point.
    d.pointer("pointermove", 110, 100);
    assert.equal(moves.length, 1);
    const preview = document.querySelector(".pointer-drag-preview");
    assert.ok(preview instanceof HTMLElement, "a copy follows the pointer");
    const placed = preview.style.transform;
    // A burst of events within one frame: nothing measured, nothing told.
    const hitsBefore = d.hits();
    for (let i = 1; i <= 8; i++) d.pointer("pointermove", 110 + i * 10, 100 + i * 5);
    assert.equal(moves.length, 1);
    assert.equal(d.hits(), hitsBefore, "no hit test per event");
    assert.equal(preview.style.transform, placed, "the copy moves with the frame");
    await nextFrame();
    assert.equal(moves.length, 2, "one onMove for the frame");
    assert.deepEqual([moves[1].x, moves[1].y], [190, 140], "with the latest point");
    assert.notEqual(preview.style.transform, placed);
    // A frame without a new point tells nothing.
    await nextFrame();
    assert.equal(moves.length, 2);
    // Ten frames of moves: ten onMoves at most.
    for (let f = 0; f < 10; f++) {
      for (let i = 0; i < 3; i++) d.pointer("pointermove", 200 + f * 10 + i, 150);
      await nextFrame();
    }
    assert.equal(moves.length, 12);
    assert.equal(dropped, null);
    // The drag ends here, or its hold on the cursor stays for the next test.
    d.window.dispatchEvent(new d.window.KeyboardEvent("keydown", { key: "Escape" }));
  } finally {
    d.restore();
  }
});

test("startPointerDrag: the release flushes the waiting frame before onDrop", async () => {
  const d = dom();
  try {
    const log: string[] = [];
    startPointerDrag(
      { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, button: 0, altKey: false, currentTarget: d.handle },
      {
        onMove: (p) => log.push(`move ${p.x},${p.y}`),
        // Notices still let the pointer through here (html.pointer-dragging, #1704).
        onDrop: (p) => log.push(`drop ${p.x},${p.y}${document.documentElement.classList.contains("pointer-dragging") ? "" : " too late"}`),
      },
    );
    d.pointer("pointermove", 110, 100);
    await nextFrame();
    d.pointer("pointermove", 150, 130);
    d.pointer("pointermove", 180, 160);
    // Let go before the frame came.
    d.pointer("pointerup", 180, 160);
    assert.deepEqual(log, ["move 110,100", "move 180,160", "drop 180,160"]);
    assert.equal(document.documentElement.classList.contains("pointer-dragging"), false);
    // Nothing runs after the drop.
    await nextFrame();
    assert.equal(log.length, 3);
  } finally {
    d.restore();
  }
});

test("startPointerDrag: Escape drops the waiting frame and cancels", async () => {
  const d = dom();
  try {
    const log: string[] = [];
    startPointerDrag(
      { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 100, button: 0, altKey: false, currentTarget: d.handle },
      { onMove: () => log.push("move"), onDrop: () => log.push("drop"), onCancel: () => log.push("cancel") },
    );
    d.pointer("pointermove", 110, 100);
    d.pointer("pointermove", 150, 100);
    d.window.dispatchEvent(new d.window.KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await nextFrame();
    assert.deepEqual(log, ["move", "cancel"]);
  } finally {
    d.restore();
  }
});
