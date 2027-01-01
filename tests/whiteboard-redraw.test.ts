// What makes the whiteboard draw its elements again: a change of the element,
// not the view, others' pointers, the timer or something else that is moved.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { act, pass, until } from "./helpers/react-page";
import { openBoard } from "./helpers/board-page";
import { keepSameItems } from "../lib/whiteboard-same-items";
import type { WhiteboardItem } from "../lib/whiteboard-model";
import { setLinkTargetPages } from "../components/page-link-icons-store";

// A text measures itself whenever it is drawn.
let drawn: string[] = [];
Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
  configurable: true,
  get(this: HTMLElement) {
    if (this.classList.contains("wb-text")) drawn.push(this.textContent!);
    return 0;
  },
});
const note = (id: string, x: number, more: Partial<WhiteboardItem> = {}): Partial<WhiteboardItem> => ({ id, type: "sticky", x, y: 100, w: 100, h: 100, text: id, ...more });
const during = async (run: () => Promise<unknown>) => {
  drawn = [];
  await run();
  await pass();
  return drawn;
};

test("panning, zooming, others' pointers and the timer draw no element again", async (t) => {
  const board = await openBoard(t, [note("a", 100), note("b", 300)]);
  const world = () => board.host.querySelector("[data-world]")!.getAttribute("transform");
  assert.equal(world(), "scale(1) translate(0 0)");
  assert.deepEqual(await during(() => board.wheel(30, 20)), []);
  assert.equal(world(), "scale(1) translate(-30 -20)");
  assert.deepEqual(await during(() => board.wheel(0, 30, true)), []);
  assert.match(world()!, /^scale\(0\.7/);

  // Their pointer, and the trail of a laser pointer.
  assert.deepEqual(await during(() => board.signal({ type: "cursor", userId: "anna", name: "Anna", x: 130, y: 120 })), []);
  const cursor = () => board.host.querySelector<HTMLElement>(".wb-cursor, .wb-cursor-edge");
  const first = cursor()!.getAttribute("style")!;
  assert.match(first, /translate\(\d+/);
  assert.deepEqual(await during(() => board.signal({ type: "cursor", userId: "anna", name: "Anna", x: 200, y: 180, laser: true }, { type: "cursor", userId: "anna", name: "Anna", x: 220, y: 190, laser: true })), []);
  assert.notEqual(cursor()!.getAttribute("style"), first);
  assert.equal(board.host.querySelectorAll(".wb-laser circle").length, 1);
  await until(() => assert.equal(board.host.querySelectorAll(".wb-laser").length, 0));
  // Elsewhere on the board: at the edge, and a click goes there.
  await board.signal({ type: "cursor", userId: "anna", name: "Anna", x: 9000, y: 200 });
  assert.equal(cursor()!.getAttribute("aria-label"), "Zu Anna springen");
  await board.signal({ type: "leave", userId: "anna" });
  assert.equal(cursor(), null);
});

test("the timer counts by itself, tells when it is over, and stands still while paused", async (t) => {
  const board = await openBoard(t, [note("a", 100)]);
  const text = () => board.host.querySelector(".wb-timer strong")?.textContent;
  const press = (name: string) => act(async () => [...board.host.querySelectorAll<HTMLButtonElement>(".wb-timer button")].find((b) => b.textContent === name)!.click());
  await board.change((doc) => doc.getMap("meta").set("timer", { endsAt: Date.now() + 60_000, remaining: 60_000, duration: 60_000 }));
  assert.match(text()!, /^(1:00|0:5\d)$/);
  assert.deepEqual(await during(() => until(() => assert.match(text()!, /^0:5\d$/))), []);
  await press("Pause");
  await until(() => {
    const timer = board.meta("timer") as { endsAt: number | null; remaining: number };
    assert.equal(timer.endsAt, null);
    assert.ok(timer.remaining > 40_000 && timer.remaining < 60_000);
  });
  let changes = 0;
  const watch = new MutationObserver(() => changes++);
  watch.observe(board.host.querySelector(".wb-timer")!, { subtree: true, childList: true, characterData: true, attributes: true });
  await pass(700);
  watch.disconnect();
  assert.equal(changes, 0);
  await board.change((doc) => doc.getMap("meta").set("timer", { endsAt: Date.now() + 400, remaining: 400, duration: 400 }));
  await until(() => assert.equal(text(), "Zeit abgelaufen"));
  assert.ok(board.host.querySelector(".wb-timer.done"));
  await press("+1 Min");
  assert.match(text()!, /^(1:00|0:5\d)$/);
});

test("moving an element draws it and the lines on it again, nothing else", async (t) => {
  const line = { id: "line", type: "connector" as const, x: 0, y: 0, w: 0, h: 0, from: { id: "a", x: 0, y: 0 }, to: { id: "b", x: 0, y: 0 }, stroke: "#000000", strokeWidth: 2 };
  const board = await openBoard(t, [note("a", 100), note("b", 300), note("c", 500), line]);
  const path = () => board.host.querySelector('[data-item="line"] path')!.getAttribute("d");
  const before = path();
  const again = await during(async () => {
    await board.change((doc) => (doc.getMap("items").get("a") as Y.Map<unknown>).set("x", 60));
    await pass();
  });
  assert.deepEqual([...new Set(again)], ["a"]);
  assert.notEqual(path(), before);
  // Its text, or votes on it.
  assert.deepEqual([...new Set(await during(() => board.change((doc) => (doc.getMap("items").get("c") as Y.Map<unknown>).set("text", "new"))))], ["new"]);
});

test("a text with a mention is measured again when the page's title arrives", async (t) => {
  const page = "3f1c0d5e-0000-4000-8000-000000000001";
  const board = await openBoard(t, [note("a", 100, { text: `[…](/#page=${page})` })]);
  assert.match(board.host.querySelector(".wb-text")!.textContent!, /…/);
  const again = await during(() => act(async () => setLinkTargetPages([{ id: page, title: "A long title", icon: "", kind: "document" }])));
  t.after(() => setLinkTargetPages([]));
  assert.ok(again.some((text) => /A long title/.test(text)), JSON.stringify(again));
});

test("the presenter's view is followed, their pointer alone moves nothing", async (t) => {
  const board = await openBoard(t, [note("a", 100)]);
  const world = () => board.host.querySelector("[data-world]")!.getAttribute("transform");
  await board.change((doc) => doc.getMap("meta").set("presenter", { userId: "anna", name: "Anna", since: 1 }));
  const at = { type: "cursor", userId: "anna", name: "Anna", view: { x: 1000, y: 500, w: 400, h: 300 } };
  await board.signal({ ...at, x: 1100, y: 600 });
  const followed = world();
  assert.notEqual(followed, "scale(1) translate(0 0)");
  await board.signal({ ...at, x: 1150, y: 640 });
  assert.equal(world(), followed);
  await board.signal({ ...at, x: 1150, y: 640, view: { x: 2000, y: 500, w: 400, h: 300 } });
  assert.notEqual(world(), followed);
});

test("elements read anew keep their object unless something of them changed", () => {
  const points = [0, 0, 1, 1];
  const a = { id: "a", type: "pen", x: 1, y: 1, w: 1, h: 1, z: 1, points } as WhiteboardItem,
    b = { id: "b", type: "sticky", x: 1, y: 1, w: 1, h: 1, z: 2 } as WhiteboardItem;
  const before = [a, b];
  assert.equal(keepSameItems(before, [{ ...a }, { ...b }]), before);
  const moved = keepSameItems(before, [{ ...a }, { ...b, x: 2 }]);
  assert.equal(moved[0], a);
  assert.equal(moved[1].x, 2);
  // A property gone or new, another order, one less.
  assert.notEqual(keepSameItems(before, [a, { ...b, text: undefined }])[1], b);
  assert.notEqual(keepSameItems([{ ...b, text: "x" }], [{ ...b }])[0].text, "x");
  assert.deepEqual(keepSameItems(before, [b, a]), [b, a]);
  assert.deepEqual(keepSameItems(before, [b]), [b]);
  assert.notEqual(keepSameItems(before, [{ ...a, points: [...points] }, b])[0], a);
});
