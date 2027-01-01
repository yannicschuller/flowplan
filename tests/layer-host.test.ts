// Escape inside a dialog (components/layer-host.ts, #232): it is left to the
// menu or block it was pressed in, and closes the dialog otherwise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document });
const { escapeForLayer, keepDialogForLayer } = await import("../components/layer-host");

// Whether the dialog stays open for Escape pressed on `target`.
function keeps(target: Element) {
  const dialog = document.querySelector("[role=dialog]");
  let kept = false;
  const listener = (event: KeyboardEvent) => {
    keepDialogForLayer(dialog, event);
    kept = event.defaultPrevented;
    assert.equal(escapeForLayer(event), kept);
  };
  document.addEventListener("keydown", listener, true);
  target.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }) as unknown as Event);
  document.removeEventListener("keydown", listener, true);
  return kept;
}

test("Escape in a menu keeps the dialog, elsewhere it does not", () => {
  document.body.innerHTML = `<div role="dialog"><button id="other"></button><div data-layer=""><button id="entry"></button></div></div><div data-layer=""><button id="outside"></button></div>`;
  assert.equal(keeps(document.getElementById("entry")!), true);
  assert.equal(keeps(document.getElementById("other")!), false);
  assert.equal(keeps(document.getElementById("outside")!), false);
});

// The key's target is the whole text there, not the block with the caret
// (a meeting as a full page in a record, #2081).
test("in a text the caret's block counts", () => {
  document.body.innerHTML = `<div role="dialog"><div id="text" contenteditable="true"><p id="plain">Davor</p><section data-layer=""><p id="meeting">Budget</p></section></div></div>`;
  const text = document.getElementById("text")!;
  Object.defineProperty(text, "isContentEditable", { value: true });
  const caret = (id: string) => document.getSelection()!.setBaseAndExtent(document.getElementById(id)!.firstChild!, 2, document.getElementById(id)!.firstChild!, 2);
  caret("meeting");
  assert.equal(keeps(text), true);
  caret("plain");
  assert.equal(keeps(text), false);
});
