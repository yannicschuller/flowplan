import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "de";
for (const [key, value] of Object.entries({
  window: win, document: win.document, HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement, HTMLSelectElement: win.HTMLSelectElement,
  HTMLOptGroupElement: win.HTMLOptGroupElement, Element: win.Element,
  MutationObserver: win.MutationObserver, Node: win.Node,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  });
}

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RecordRecurrence } = await import("../modules/databases/ui/record-recurrence");

test("the recurrence panel saves on Escape with the current row version and restores focus", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  type Command = Parameters<Parameters<typeof RecordRecurrence>[0]["act"]>[0];
  const commands: Command[] = [];
  const rule = { freq: "weekly", interval: 2, count: 5 };
  const render = (editable: boolean, version: number) => act(async () => root.render(
    createElement(RecordRecurrence, {
      row: { id: "record", version, recurrence: JSON.stringify(rule) },
      editable, autoOpen: true,
      act: async (command) => { commands.push(command); },
    }),
  ));
  try {
    await render(false, 3);
    assert.match(host.querySelector(".readonly")!.textContent, /Alle 2 Wochen/);
    assert.equal(host.querySelector("button"), null);
    await render(true, 3);
    const interval = document.querySelector<HTMLInputElement>('.recurrence-choice input[type="number"]')!;
    assert.equal(document.activeElement === interval, true);
    await render(true, 4);
    interval.value = "101";
    await act(async () => {
      interval.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await new Promise((resolve) => win.requestAnimationFrame(resolve));
    });
    assert.deepEqual(commands, [{
      action: "row.recurrence", rowId: "record", version: 4,
      recurrence: { ...rule, interval: 99 },
    }]);
    assert.equal(document.querySelector(".recurrence-choice"), null);
    assert.equal(document.activeElement === host.querySelector("button"), true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    await win.happyDOM.close();
  }
});
