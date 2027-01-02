// A message that comes as the work ends and its dialog with it ("Import
// gestoppt: 5.000 von 5.003 …" in the import's progress window, #2081): the
// dialog hands it on as it closes, nobody could read it there.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  location: win.location,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { Modal, reportError, setErrorToaster } = await import("../components/ui");

const toasts: string[] = [];
setErrorToaster((view) => toasts.push(`${view.title} ${view.detail ?? ""}`.trim()));
const said = () => toasts.splice(0).join(" | ");
const inDialog = () => document.querySelector("[role=dialog] .error-alert")?.textContent ?? "";

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
// A page that takes long to draw what the work brought (thousands of new records).
const Slow = () => {
  for (const until = performance.now() + 700; performance.now() < until; );
  return null;
};
const page = (dialog: "open" | "closed" | "gone", slow = false) =>
  root.render(h(React.Fragment, null, slow ? h(Slow) : null, dialog === "gone" ? null : h(Modal, { open: dialog === "open", onClose: () => {}, title: "Import läuft", children: h("button", null, "Abbrechen") })));
const show = (dialog: "open" | "closed" | "gone") => act(async () => page(dialog));

test("a dialog that closes right after its message hands it on; one that was there to read stays said", async () => {
  for (const closing of ["closed", "gone"] as const)
    for (const slow of [false, true]) {
      await show("open");
      await act(async () => {
        reportError("Import gestoppt.");
        page(closing, slow);
      });
      assert.match(said(), /Import gestoppt\./, `${closing}, slow: ${slow}`);
      await show("gone");
      assert.equal(said(), "");
    }

  // It stands in the dialog, and was read there.
  await show("open");
  await act(async () => reportError("Zu viele Spalten."));
  assert.match(inDialog(), /Zu viele Spalten\./);
  assert.equal(said(), "");
  const now = Date.now();
  const clock = mock.method(Date, "now", () => now + 5_000);
  await show("gone");
  clock.mock.restore();
  assert.equal(said(), "");

  // Closed without a message, or after the message was put away.
  await show("open");
  await show("gone");
  await show("open");
  await act(async () => reportError("Weg damit."));
  await act(async () => document.querySelector<HTMLButtonElement>("[role=dialog] .error-alert button")!.click());
  await show("gone");
  assert.equal(said(), "");
});
