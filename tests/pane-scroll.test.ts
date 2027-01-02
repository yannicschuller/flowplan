import { test } from "node:test";
import assert from "node:assert/strict";
import { keepPosition, paneTarget, returnTo } from "../lib/pane-scroll";

// #262: a place starts at its top unless its own history entry kept a
// position for it – never the position of another place.
test("the pane's target: the entry's own position for the same place, else the top", () => {
  const kept = new Map<string, { place: string; top: number }>();
  keepPosition(kept, "e1", "page:a", 2000);
  keepPosition(kept, "e0", "home:", 0);
  assert.equal(paneTarget(kept, "e1", "page:a"), 2000);
  assert.equal(paneTarget(kept, "e0", "home:"), 0);
  // A new entry, or the entry now showing another place: the top.
  assert.equal(paneTarget(kept, "e2", "home:"), 0);
  assert.equal(paneTarget(kept, "e1", "home:"), 0);
  // Without the Navigation API: no entries, the top.
  assert.equal(paneTarget(kept, null, "page:a"), 0);
});

test("only the newest entries are kept", () => {
  const kept = new Map<string, { place: string; top: number }>();
  for (let i = 0; i < 5; i++) keepPosition(kept, `e${i}`, "page:a", i * 10, 3);
  keepPosition(kept, "e2", "page:a", 99, 3);
  assert.deepEqual([...kept.keys()], ["e3", "e4", "e2"]);
  assert.equal(paneTarget(kept, "e0", "page:a"), 0);
});

// A pane whose content grows, with a clock and frames of its own.
function pane(height: number, view = 500) {
  let top = 0,
    now = 0;
  const frames = new Map<number, () => void>();
  const g = globalThis as Record<string, unknown>;
  const before = { requestAnimationFrame: g.requestAnimationFrame, cancelAnimationFrame: g.cancelAnimationFrame, now: performance.now };
  let ids = 0;
  g.requestAnimationFrame = (run: () => void) => (frames.set(++ids, run), ids);
  g.cancelAnimationFrame = (id: number) => void frames.delete(id);
  performance.now = () => now;
  return {
    el: {
      get scrollTop() { return top; },
      set scrollTop(value: number) { top = Math.max(0, Math.min(value, height - view)); },
      get scrollHeight() { return height; },
    },
    grow: (by: number) => void (height += by),
    pass(ms: number) {
      for (const until = now + ms; now < until; ) {
        now += 16;
        const due = [...frames.values()];
        frames.clear();
        for (const run of due) run();
      }
    },
    waiting: () => frames.size > 0,
    over: () => void (Object.assign(g, { requestAnimationFrame: before.requestAnimationFrame, cancelAnimationFrame: before.cancelAnimationFrame }), (performance.now = before.now)),
  };
}

test("back on a page whose content still comes in: its place is kept until the height is steady", (t) => {
  const p = pane(600);
  t.after(p.over);
  let ended = 0;
  returnTo(p.el, 2000, () => void ended++);
  assert.equal(p.el.scrollTop, 100, "as far as it goes");
  p.grow(3000);
  p.pass(50);
  assert.equal(p.el.scrollTop, 2000);
  // Something above grows, and a browser that corrects for it has moved on.
  p.grow(300);
  p.el.scrollTop = 2300;
  p.pass(50);
  assert.equal(p.el.scrollTop, 2000);
  assert.equal(ended, 0);
  p.pass(700);
  assert.deepEqual([ended, p.waiting()], [1, false]);
  // Left alone from here on.
  p.el.scrollTop = 40;
  p.pass(100);
  assert.equal(p.el.scrollTop, 40);
});

test("a jump elsewhere while the page comes in is not undone; a page that became shorter does not wait for ever", (t) => {
  const p = pane(4000);
  t.after(p.over);
  let ended = 0;
  returnTo(p.el, 2000, () => void ended++);
  p.pass(50);
  p.el.scrollTop = 900;
  p.pass(50);
  assert.deepEqual([p.el.scrollTop, ended], [900, 1]);
  returnTo(p.el, 9000, () => void ended++);
  p.pass(3000);
  assert.deepEqual([p.el.scrollTop, ended, p.waiting()], [3500, 2, false]);
});
