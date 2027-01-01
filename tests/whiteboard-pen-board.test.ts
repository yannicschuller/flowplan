// The pen on the whiteboard itself (components/whiteboard/pen-draft.tsx): the
// running stroke is drawn by itself, the finished one by the board – never
// both, never neither –, and leaving in the middle of a stroke saves it.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { act, pass, until } from "./helpers/react-page";
import { openBoard } from "./helpers/board-page";

const strokes = (host: HTMLElement) => ({ draft: host.querySelectorAll("[data-pen-draft] path").length, board: host.querySelectorAll(".wb-pen path").length });
async function drawing(t: TestContext, more: Record<string, unknown> = {}) {
  const board = await openBoard(t, [{ id: "note", type: "sticky", x: 500, y: 500, w: 200, h: 200, text: "Note" }]);
  await board.tool("Zeichnen");
  await board.pointer("down", 100, 100, more);
  for (let i = 1; i <= 20; i++) await board.pointer("move", 100 + i * 5, 100 + (i % 2) * 10, more);
  return board;
}

test("the running stroke is a draft; lifted, the board draws it in the same picture", async (t) => {
  const board = await drawing(t);
  await pass();
  assert.deepEqual(strokes(board.host), { draft: 1, board: 0 });
  const d = board.host.querySelector("[data-pen-draft] path")!.getAttribute("d")!;
  assert.match(d, /^M 100 100 L 105 110 L 110 100/);
  // Every picture from the lift on shows the stroke exactly once.
  const pictures = new Set<string>();
  const watch = new MutationObserver(() => pictures.add(JSON.stringify(strokes(board.host))));
  watch.observe(board.canvas, { subtree: true, childList: true });
  await board.pointer("up", 200, 100);
  await until(() => assert.deepEqual(strokes(board.host), { draft: 0, board: 1 }));
  watch.disconnect();
  assert.deepEqual([...pictures], [JSON.stringify({ draft: 0, board: 1 })]);
  const after = board.host.querySelector(".wb-pen path")!;
  assert.match(after.getAttribute("d")!, /^M 100 100 L 105 110 L 110 100/);
  assert.equal(after.getAttribute("stroke-width"), "3");
  await until(() => assert.equal(board.server().filter((i) => i.type === "pen").length, 1));
});

test("a stroke that goes on is saved meanwhile and still shown once", async (t) => {
  const board = await drawing(t, { pointerType: "pen" });
  // Saved after a second, sent with the board's next exchange.
  await until(() => assert.equal(board.server().filter((i) => i.type === "pen").length, 1));
  assert.deepEqual(strokes(board.host), { draft: 1, board: 0 });
  await board.pointer("move", 400, 400, { pointerType: "pen" });
  // The system takes the pen away: what was drawn stays, later moves add nothing.
  await board.pointer("cancel", 400, 400, { pointerType: "pen" });
  await board.pointer("move", 900, 900, { pointerType: "pen" });
  await until(() => assert.deepEqual(strokes(board.host), { draft: 0, board: 1 }));
  await until(() => {
    const [pen, ...more] = board.server().filter((i) => i.type === "pen");
    assert.equal(more.length, 0);
    assert.equal(pen.points!.length, 22 * 2);
    assert.equal(pen.pressures!.length, 22);
    assert.equal(pen.x + pen.w, 400);
  });
});

test("a second finger, or the page closed in the middle: the stroke is kept", async (t) => {
  const two = await drawing(t, { pointerType: "touch" });
  await two.pointer("down", 300, 300, { pointerType: "touch", pointerId: 2 });
  await until(() => assert.deepEqual(strokes(two.host), { draft: 0, board: 1 }));
  await two.end();
  assert.equal(two.server().filter((i) => i.type === "pen").length, 1);

  const closed = await drawing(t);
  assert.equal(closed.updates().length, 0);
  await act(async () => void window.dispatchEvent(new Event("pagehide")));
  assert.equal(closed.server().find((i) => i.type === "pen")?.points?.length, 21 * 2);
  await closed.end();

  const left = await drawing(t);
  await left.end();
  assert.equal(left.server().find((i) => i.type === "pen")?.points?.length, 21 * 2);
});
