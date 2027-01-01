// A bar of buttons as one Tab stop (components/toolbar-keys.ts): what happens
// to the focus when the button that has it is switched off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, resized, win } from "./helpers/react-page";

const { createElement: h } = await import("react");
const { ownToolbarKey, useToolbarKeys } = await import("../components/toolbar-keys");
const { Presentation } = await import("../components/presentation");
const { NotebookPresentation } = await import("../components/notebook/notebook-presentation");
const { emptyInk } = await import("../lib/ink/model");

// Nothing has a size here, and nobody else listens.
win.Element.prototype.getClientRects = () => [{}] as never;
Object.assign(globalThis, {
  BroadcastChannel: class {
    postMessage() {}
    close() {}
  },
  fetch: async () => new Response("{}"),
});

function Bar({ undo }: { undo: boolean }) {
  return h("div", { role: "toolbar", ref: useToolbarKeys<HTMLDivElement>() }, h("button", { id: "undo", disabled: !undo }), h("button", { id: "redo" }));
}
const button = (id: string) => document.getElementById(id)!;
// Whether the bar keeps the arrow keys from a surface that listens on the
// window (with Up, which does not move in a level bar).
function barTakesArrows() {
  let taken: boolean | undefined;
  const hear = (event: Event) => (taken = ownToolbarKey(event as KeyboardEvent));
  window.addEventListener("keydown", hear, true);
  document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  window.removeEventListener("keydown", hear, true);
  return taken;
}

test("a button that is switched off hands the focus on, and that it was only clicked", async () => {
  const { draw, end } = mount();
  await draw(h(Bar, { undo: true }));
  await resized();
  // By keyboard the arrow keys are the bar's, on the next button as well.
  button("undo").focus();
  assert.equal(barTakesArrows(), true);
  await draw(h(Bar, { undo: false }));
  await pass();
  assert.equal(document.activeElement, button("redo"));
  assert.equal(barTakesArrows(), true);
  // "Undo" clicked, then Ctrl+Z until nothing is left: the arrow keys go on
  // moving what is selected.
  await draw(h(Bar, { undo: true }));
  button("undo").focus();
  button("undo").dispatchEvent(new win.Event("pointerdown", { bubbles: true }) as unknown as Event);
  assert.equal(barTakesArrows(), false);
  await draw(h(Bar, { undo: false }));
  await pass();
  assert.equal(document.activeElement, button("redo"));
  assert.equal(barTakesArrows(), false);
  await end();
});

// "Next" was switched off on the last slide, and the button beside it took the
// next press: it ended the notebook's presentation, or opened the presenter view.
test("a presentation's arrow that reached the end keeps the focus and the keys", async () => {
  const closed: string[] = [];
  const onClose = () => closed.push("closed");
  const sheets = ["a", "b"].map((id, position) => ({ id, position, paper: {}, background: null }));
  const size = { width: 595, height: 842 };
  const shows = [
    h(Presentation, { html: "<h1>A</h1><h1>B</h1>", title: "T", onClose }),
    h(NotebookPresentation, { pageId: "p", title: "T", sheets, sizes: new Map(sheets.map((s) => [s.id, size])), layouts: new Map(), doc: emptyInk(), start: "a", follow: null, onPoint: () => () => {}, onFollowLink: () => {}, onClose }),
  ];
  for (const show of shows) {
    const { draw, end } = mount();
    await draw(show);
    await resized();
    const bar = document.querySelector("[role='toolbar']")!;
    const [back, next] = ["Vorherige", "Nächste"].map((name) => bar.querySelector<HTMLButtonElement>(`[aria-label^='${name}']`)!);
    const off = () => [back, next].map((arrow) => arrow.getAttribute("aria-disabled"));
    assert.deepEqual(off(), ["true", null]);
    await act(async () => {
      next.focus();
      next.dispatchEvent(new win.Event("pointerdown", { bubbles: true }) as unknown as Event);
      next.click();
    });
    await pass();
    assert.deepEqual(off(), [null, "true"]);
    assert.equal(document.activeElement, next);
    await act(async () => next.click());
    assert.deepEqual(off(), [null, "true"]);
    // Only clicked: the arrow keys still turn the slides.
    await act(async () => void next.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })));
    assert.deepEqual(off(), ["true", null]);
    await end();
  }
  assert.deepEqual(closed, []);
});
