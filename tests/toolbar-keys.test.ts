// A bar of buttons as one Tab stop (components/toolbar-keys.ts): what happens
// to the focus when the button that has it is switched off.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReactElement } from "react";
import { act, mount, pass, resized, win } from "./helpers/react-page";

const { createElement: h, useState } = await import("react");
const { ownToolbarKey, useToolbarKeys } = await import("../components/toolbar-keys");
const { Presentation } = await import("../components/presentation");
const { NotebookPresentation } = await import("../components/notebook/notebook-presentation");
const { InkToolbar } = await import("../components/ink/ink-toolbar");
const { useInkEditor } = await import("../components/ink/use-ink-editor");
const { ImageAnnotator } = await import("../components/image-annotator");
const { OcclusionEditor } = await import("../components/study/occlusion-editor");
const { InsertBar } = await import("../components/office/slides/tools");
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
// Pictures load at once, and a canvas takes every drawing.
Object.assign(win, {
  Image: class {
    naturalWidth = 400;
    naturalHeight = 300;
    onload?: () => void;
    set src(_: string) {
      setTimeout(() => this.onload?.(), 0);
    }
  },
});
Object.defineProperty(win.HTMLElement.prototype, "clientWidth", { value: 1000 });
win.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => ({ width: 10 }), set: () => true }) as never;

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

// Undo and Redo were switched off without a step, and the button beside them
// took the next press: after the last Redo "Remove all markings", or "Paste",
// after the last Undo Redo.
test("Undo and Redo of the markup bars keep the focus without a step", async (t) => {
  const pen = { type: "pen", color: "#e03131", width: 2, points: [[1, 1], [9, 9]] };
  const line = { id: "a", type: "pen", color: "#e03131", width: 2, points: [1, 1, 9, 9] } as never;
  const ink = emptyInk();
  let editor!: ReturnType<typeof useInkEditor>;
  function Ink() {
    editor = useInkEditor(ink);
    return h(InkToolbar, { editor });
  }
  function Slides() {
    const [step, setStep] = useState(2);
    const to = (next: number) => (next < 0 || next > 2 ? null : () => setStep(next));
    const none = () => {};
    return h(InsertBar, { insert: {} as never, layouts: [], frame: {} as never, undo: to(step - 1), redo: to(step + 1), zoom: "fit", percent: 100, onZoom: none, onPresent: none, onPresenter: null, readOnly: false, back: none });
  }
  const press = async (label?: string) => {
    await act(async () => (label ? document.querySelector<HTMLElement>(`[aria-label='${label}']`)! : (document.activeElement as HTMLElement)).click());
    await pass();
  };
  const save = async () => {};
  const onClose = () => {};
  // Each with two steps taken.
  const bars: [string, ReactElement, () => Promise<void>][] = [
    ["a picture", h(ImageAnnotator, { src: "/a.png", original: "/a.png", annotations: JSON.stringify([pen, pen]), onSave: save, onClose }), pass],
    ["ink", h(Ink), async () => {
      for (let i = 0; i < 2; i++) await act(async () => editor.paste("p", [line]));
    }],
    ["masks", h(OcclusionEditor, { src: "/a.png", alt: "", value: null, onSave: save, onClose }), async () => {
      await act(async () => void document.querySelector(".occlusion-edit-frame img")!.dispatchEvent(new Event("load")));
      for (let i = 0; i < 2; i++) await press("Maske hinzufügen");
    }],
    ["slides", h(Slides), pass],
  ];
  for (const [name, view, take] of bars)
    await t.test(name, async (t) => {
      const { draw, end } = mount();
      t.after(end);
      await draw(view);
      await pass();
      await take();
      await resized();
      const [undo, redo] = ["Rückgängig", "Wiederholen"].map((label) => document.querySelector<HTMLElement>(`[role='toolbar'] [aria-label='${label}']`)!);
      const off = () => [undo, redo].map((el) => el.matches(":disabled, [aria-disabled='true']"));
      assert.deepEqual(off(), [false, true]);
      for (const [el, last] of [[undo, [true, false]], [redo, [false, true]]] as const) {
        el.focus();
        // Once more than there are steps.
        for (let i = 0; i < 3; i++) await press();
        assert.equal(document.activeElement?.getAttribute("aria-label"), el.getAttribute("aria-label"));
        assert.deepEqual(off(), last);
      }
      // Without a step Redo leaves the chosen marking alone, too.
      const mark = document.querySelector<HTMLElement>(".annotator-mark");
      if (name === "a picture") {
        await act(async () => mark!.focus());
        assert.equal(mark!.getAttribute("aria-pressed"), "true");
        await press("Wiederholen");
        assert.equal(mark!.getAttribute("aria-pressed"), "true");
      }
    });
});
