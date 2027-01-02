// A file going up or a voice note becoming text holds its page
// (components/editor-work.ts): leaving asks first, and leaving anyway ends
// what was on its way.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mount, win } from "./helpers/react-page";

const g = globalThis as Record<string, unknown>;
g.history = win.history;
const { createElement } = await import("react");
const { useEditorWork, useHeldUpload } = await import("../components/editor-work");
const { leavesUnsaved, mayLeave } = await import("../lib/leave-guard");
type Begin = ReturnType<typeof useEditorWork>;

const PAGE = "10000000-0000-4000-8000-000000000001",
  OTHER = "10000000-0000-4000-8000-000000000002",
  ROW = "10000000-0000-4000-8000-000000000003";
let asked: string[] = [];
let answer = false;
(win as unknown as { confirm: (text: string) => boolean }).confirm = (text) => (asked.push(text), answer);
// Whether closing the tab asks.
const warns = () => !win.dispatchEvent(new win.Event("beforeunload", { cancelable: true }));
async function editor(address: string, className = "") {
  win.location.hash = address;
  asked = [];
  answer = false;
  let begin!: Begin;
  let dom: Element | null = null;
  const page = mount();
  const Editor = () => {
    begin = useEditorWork(() => dom);
    return createElement("div", { className, ref: (el: Element | null) => void (dom = el) });
  };
  await page.draw(createElement(Editor));
  return { page, begin };
}

test("leaving the page, or closing the tab, asks while a file goes up, and only then", async () => {
  const { page, begin } = await editor(`#page=${PAGE}`);
  assert.equal(warns(), false);
  assert.equal(leavesUnsaved(`page=${OTHER}`), false);
  const first = begin({ file: "a.mp4", cancel: () => assert.fail("still wanted") });
  const second = begin({ file: "b.mp4", cancel: () => assert.fail("still wanted") });
  assert.equal(warns(), true);
  // The same page with a block, or a record open over it, is not left.
  assert.equal(leavesUnsaved(`page=${PAGE}&block=x1`), false);
  assert.equal(leavesUnsaved(`page=${PAGE}&row=${ROW}`), false);
  assert.equal(await mayLeave(`page=${OTHER}`), false);
  assert.match(asked[0], /^2 Dateien werden noch hochgeladen/);
  first();
  assert.equal(await mayLeave("home"), false);
  assert.match(asked[1], /„b\.mp4“/);
  second();
  assert.equal(warns(), false);
  assert.equal(await mayLeave("home"), true);
  assert.equal(asked.length, 2);
  await page.end();
});

test("leaving anyway ends the upload, and the next page is free", async () => {
  const { page, begin } = await editor(`#page=${PAGE}&row=${ROW}`);
  let cancelled = 0;
  const over = begin({ cancel: () => void cancelled++ });
  assert.equal(leavesUnsaved(`page=${PAGE}&row=${ROW}&full=1`), false);
  // Closing the record leaves it.
  assert.equal(leavesUnsaved(`page=${PAGE}`), true);
  answer = true;
  assert.equal(await mayLeave(`page=${PAGE}`), true);
  assert.match(asked[0], /Sprachnotiz/);
  assert.equal(cancelled, 1);
  over();
  assert.equal(warns(), false);
  // Held anew for the next one; gone with the editor.
  begin({ file: "c.pdf", cancel: () => {} });
  assert.equal(warns(), true);
  await page.end();
  assert.equal(warns(), false);
});

test("an editor beside the open page is not left with the address, only with the tab", async () => {
  const { page, begin } = await editor(`#page=${PAGE}`, "split-pane");
  begin({ file: "a.mp4", cancel: () => {} });
  assert.equal(leavesUnsaved(`page=${OTHER}`), false);
  assert.equal(warns(), true);
  await page.end();
});

test("a voice note whose page is closed already does not hold the next one", async () => {
  const { page, begin } = await editor(`#page=${PAGE}`);
  await page.end();
  win.location.hash = `#page=${OTHER}`;
  const over = begin({ cancel: () => assert.fail("its words are still offered") });
  assert.equal(leavesUnsaved(`page=${PAGE}`), false);
  assert.equal(warns(), true);
  over();
  assert.equal(warns(), false);
});

test("a recording that is nowhere else is named as lost", async () => {
  const { page, begin } = await editor("#chat=1");
  begin({ file: "a.pdf", cancel: () => {} });
  begin({ file: "clip.webm", only: true, cancel: () => {} });
  assert.equal(await mayLeave("chat=2"), false);
  assert.match(asked[0], /„clip\.webm“.*geht die Aufnahme verloren/);
  await page.end();
});

test("an upload of a board or a notebook holds its page, and ends when it is left", async () => {
  win.location.hash = `#page=${PAGE}`;
  asked = [];
  let held!: ReturnType<typeof useHeldUpload>;
  let dom: Element | null = null;
  const page = mount();
  const Board = () => {
    held = useHeldUpload(() => dom);
    return createElement("div", { ref: (el: Element | null) => void (dom = el) });
  };
  await page.draw(createElement(Board));
  assert.equal(await held("a.png", async () => "stored"), "stored");
  assert.equal(warns(), false);
  const ended = held("b.png", (stop) => new Promise((_, fail) => stop.addEventListener("abort", () => fail(new Error("ended")))));
  assert.equal(warns(), true);
  answer = true;
  const over = assert.rejects(ended, /ended/);
  assert.equal(await mayLeave(`page=${OTHER}`), true);
  assert.match(asked[0], /„b\.png“/);
  await over;
  assert.equal(warns(), false);
  await page.end();
});
