// The handle on a list's title edge (#932, components/list-title-width.tsx)
// in a small DOM: a drag moves the edge with the pointer from where the
// handle is – also when the titles are shorter than the least width.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  PointerEvent: win.PointerEvent,
  MouseEvent: win.MouseEvent,
  KeyboardEvent: win.KeyboardEvent,
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { ListTitleResizer } = await import("../components/list-title-width");

// A list whose titles are `widths` px wide, starting 20 px from the window's edge.
function setup(widths: number[], width: number | undefined) {
  const list = document.createElement("div");
  document.body.append(list);
  for (const w of widths) {
    const title = document.createElement("span");
    title.className = "record-list-title";
    title.getBoundingClientRect = () => ({ left: 20, right: 20 + w, width: w, top: 0, bottom: 20, height: 20, x: 20, y: 0 }) as DOMRect;
    list.append(title);
  }
  const host = document.createElement("div");
  list.append(host);
  const root = createRoot(host);
  const saved: (number | undefined)[] = [];
  act(() =>
    root.render(
      React.createElement(ListTitleResizer, {
        listRef: { current: list as unknown as HTMLElement },
        width,
        onLive: () => {},
        onSave: async (w: number | undefined) => saved.push(w),
      }),
    ),
  );
  const handle = host.querySelector('[role="separator"]') as unknown as HTMLElement;
  (handle as unknown as { setPointerCapture: () => void }).setPointerCapture = () => {};
  const pointer = (type: string, clientX: number) =>
    act(() => {
      handle.dispatchEvent(new win.PointerEvent(type, { bubbles: true, cancelable: true, clientX, button: 0, pointerId: 1 }) as unknown as Event);
    });
  const done = () => {
    act(() => root.unmount());
    list.remove();
  };
  return { handle, pointer, saved, done };
}

test("dragging short titles' edge 220 px to the right gives 300 px, where the pointer is", async () => {
  // The widest title 80 px: the handle sits at 100 px (20 + 80).
  const { pointer, saved, done } = setup([50, 80], undefined);
  pointer("pointerdown", 100);
  pointer("pointermove", 200);
  pointer("pointermove", 320);
  pointer("pointerup", 320);
  await act(async () => {});
  assert.deepEqual(saved, [300], "the edge follows the pointer (it jumped 40 px ahead from the least width)");
  done();
});

test("a saved width: the drag starts there; the arrow keys step from the width on screen", async () => {
  const drag = setup([300], 300);
  drag.pointer("pointerdown", 320);
  drag.pointer("pointermove", 360);
  drag.pointer("pointerup", 360);
  await act(async () => {});
  assert.deepEqual(drag.saved, [340]);
  drag.done();
  const keys = setup([80], undefined);
  act(() => {
    keys.handle.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }) as unknown as Event);
  });
  await act(async () => {});
  assert.deepEqual(keys.saved, [120], "80 + 20, at least the least width");
  keys.done();
});
