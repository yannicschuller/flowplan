// What the office editors do around typing, and the days the reader sees.
process.env.TZ = "Europe/Berlin";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
let fine = true;
Object.assign(win, { matchMedia: () => ({ get matches() { return fine; } }) });
Object.assign(globalThis, { window: win, document: win.document, HTMLTextAreaElement: win.HTMLTextAreaElement, KeyboardEvent: win.KeyboardEvent, InputEvent: win.InputEvent });
const { catchTyping } = await import("../modules/office/ui/sheet/typing");
const { sameSelection } = await import("../modules/office/ui/document/view");
const { replaced } = await import("../modules/office/ui/document/replaced");
const { localDay } = await import("../modules/ui/ui/local-day");

const later = () => new Promise((done) => setTimeout(done, 5));
// The parts of the grid it works with: keys only count on its container, and
// Backspace opens the cell.
function grid() {
  win.document.body.innerHTML = '<div id="host"><div class="ic-workbook-container" tabindex="0"><div class="ic-worksheet-editor-wrapper"><div class="ic-editor-container--hidden"><textarea></textarea></div></div></div></div>';
  const host = win.document.getElementById("host")!,
    root = host.querySelector<never>(".ic-workbook-container")! as unknown as HTMLElement,
    field = host.querySelector("textarea")! as unknown as HTMLTextAreaElement;
  const keys: string[] = [];
  root.addEventListener("keydown", (event) => {
    if (event.target !== root) return;
    keys.push(event.key);
    if (event.key === "Backspace") field.parentElement!.className = "";
    if (event.key !== "c") event.preventDefault();
  });
  return { host: host as unknown as HTMLElement, root, field, keys, stop: catchTyping(host as unknown as HTMLElement) };
}
const key = (name: string, more = {}) => new win.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more }) as unknown as KeyboardEvent;
const input = (inputType: string) => new win.InputEvent("beforeinput", { inputType, data: "x", bubbles: true, cancelable: true }) as unknown as InputEvent;

test("a selected cell takes text that does not come as keys", async () => {
  fine = true;
  const { root, field, keys, stop } = grid();
  root.focus();
  await later();
  assert.equal(document.activeElement, field);
  // Keys go to the grid, once, and what it leaves alone the browser does.
  const arrow = key("ArrowDown"),
    copy = key("c", { ctrlKey: true });
  field.dispatchEvent(arrow);
  field.dispatchEvent(copy);
  assert.deepEqual([keys.splice(0), arrow.defaultPrevented, copy.defaultPrevented], [["ArrowDown", "c"], true, false]);
  // A line break is no text.
  const line = input("insertLineBreak");
  field.dispatchEvent(line);
  assert.deepEqual([line.defaultPrevented, keys.length], [true, 0]);
  // Text opens the cell and goes into it.
  const text = input("insertText");
  field.dispatchEvent(text);
  assert.deepEqual([text.defaultPrevented, keys.splice(0)], [false, ["Backspace"]]);
  // Written in: the field's own keys stay with it, the input method's too.
  field.dispatchEvent(input("insertText"));
  field.dispatchEvent(key("a"));
  assert.deepEqual(keys, []);
  stop();
});

test("an input method opens the cell; given up, the cell closes again", async () => {
  const { root, field, keys, stop } = grid();
  root.focus();
  await later();
  const heard: string[] = [];
  field.addEventListener("keydown", (event) => heard.push(event.key));
  field.dispatchEvent(new win.Event("compositionstart", { bubbles: true }) as unknown as Event);
  assert.deepEqual(keys, ["Backspace"]);
  // Enter takes its suggestion, not the cell.
  field.dispatchEvent(key("Enter", { isComposing: true }));
  assert.deepEqual(heard, []);
  field.dispatchEvent(new win.Event("compositionend", { bubbles: true }) as unknown as Event);
  await later();
  assert.deepEqual(heard, ["Escape"]);
  stop();
});

test("on a phone a cell that is only selected does not bring up the keyboard", async () => {
  fine = false;
  const { root, stop } = grid();
  root.focus();
  await later();
  assert.equal(document.activeElement, root);
  stop();
});

test("another view of the document takes over the selection, not the focus", () => {
  class Selection {
    static fromJSON(_doc: unknown, json: unknown) {
      return { taken: json };
    }
  }
  class TextSelection extends Selection {}
  const done: unknown[] = [];
  const tr = { setSelection: (selection: unknown) => (done.push(selection), tr), setMeta: () => tr };
  const view = { dispatch: () => done.push("dispatched"), focus: () => assert.fail("focus") };
  const from = { state: { selection: { toJSON: () => ({ type: "text", anchor: 3, head: 5 }) } } };
  sameSelection(from as never, { state: { tr, doc: {}, selection: new TextSelection() }, view } as never);
  assert.deepEqual(done, [{ taken: { type: "text", anchor: 3, head: 5 } }, "dispatched"]);
});

test("a tracked replacement: the old text and the new one", () => {
  const node = (text: string, ...marks: [string, string][]) => ({ isText: true, text, marks: marks.map(([name, id]) => ({ type: { name }, attrs: { id } })) });
  const doc = { descendants: (look: (n: ReturnType<typeof node>) => void) => [node("Delta "), node("Eps", ["trackDelete", "1"]), node("ilon", ["bold", ""], ["trackDelete", "1"]), node("NEUWORT", ["trackInsert", "1"]), node("Theta", ["trackDelete", "2"])].forEach(look) };
  assert.deepEqual(replaced(doc as never, "1"), { deletedText: "Epsilon", insertedText: "NEUWORT" });
  assert.equal(replaced(doc as never, "2"), null);
});

test("days are the ones where the person is", async (t) => {
  const night = Date.parse("2026-12-26T23:10:00Z");
  assert.equal(localDay(night, "de-DE", true), "27. Dezember 2026");
  assert.equal(localDay(night, "de-DE", true, "UTC"), "26. Dezember 2026");
  t.mock.timers.enable({ apis: ["Date"], now: night });
  let sent: { today?: string } = {};
  t.mock.method(globalThis, "fetch", async (_url: string, init: { body: string }) => ((sent = JSON.parse(init.body)), Response.json({ id: "f", name: "Rechnung.xlsx", pageId: "p" })));
  const { newOfficeFile } = await import("../modules/files/office-client");
  await newOfficeFile({ pageId: "p" }, "sheet", "Rechnung", "invoice");
  assert.equal(sent.today, "2026-12-27");
});
