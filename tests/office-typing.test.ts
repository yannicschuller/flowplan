// What the office editors do around typing, and the days the reader sees.
process.env.TZ = "Europe/Berlin";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { z } from "zod";
import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Marked } from "../modules/office/ui/document/replaced";

const newFile = z.object({ today: z.string() });
let sent: z.infer<typeof newFile> | null = null;
const win = new Window({
  url: "https://flowplan.test/",
  settings: {
    fetch: {
      interceptor: {
        async beforeAsyncRequest({ request, window }) {
          sent = newFile.parse(await request.json());
          return window.Response.json({ id: "f", name: "Rechnung.xlsx", pageId: "p" });
        },
      },
    },
  },
});
let fine = true;
Object.assign(win, { matchMedia: () => ({ get matches() { return fine; } }) });
const page = { window: win, document: win.document, HTMLTextAreaElement: win.HTMLTextAreaElement, KeyboardEvent: win.KeyboardEvent, InputEvent: win.InputEvent, CompositionEvent: win.CompositionEvent, fetch: win.fetch.bind(win) };
for (const [name, value] of Object.entries(page)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
const { catchTyping } = await import("../modules/office/ui/sheet/typing");
const { sameSelection } = await import("../modules/office/ui/document/view");
const { replaced } = await import("../modules/office/ui/document/replaced");
const { localDay } = await import("../modules/ui/ui/local-day");

const later = () => new Promise((done) => setTimeout(done, 5));
// The parts of the grid it works with: keys only count on its container, and
// Backspace opens the cell.
function grid() {
  document.body.innerHTML = '<div id="host"><div class="ic-workbook-container" tabindex="0"><div class="ic-worksheet-editor-wrapper"><div class="ic-editor-container--hidden"><textarea></textarea></div></div></div></div>';
  const host = document.getElementById("host")!,
    root = host.querySelector<HTMLElement>(".ic-workbook-container")!,
    field = host.querySelector("textarea")!;
  const keys: string[] = [];
  root.addEventListener("keydown", (event) => {
    if (event.target !== root) return;
    keys.push(event.key);
    if (event.key === "Backspace") field.parentElement!.className = "";
    if (event.key !== "c") event.preventDefault();
  });
  return { host, root, field, keys, stop: catchTyping(host) };
}
const key = (name: string, more = {}) => new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more });
const input = (inputType: string) => new InputEvent("beforeinput", { inputType, data: "x", bubbles: true, cancelable: true });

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
  field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  assert.deepEqual(keys, ["Backspace"]);
  // Enter takes its suggestion, not the cell.
  field.dispatchEvent(key("Enter", { isComposing: true }));
  assert.deepEqual(heard, []);
  field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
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
  const schema = new Schema({ nodes: { doc: { content: "paragraph+" }, paragraph: { content: "text*", toDOM: () => ["p", 0] }, text: {} } });
  const doc = schema.node("doc", null, [schema.node("paragraph", null, [schema.text("Delta")])]);
  const from = EditorState.create({ doc, selection: TextSelection.create(doc, 3, 5) });
  // The other view: the same text, with the caret at its beginning.
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, 1) });
  const dispatch = (tr: Transaction) => {
    assert.equal(tr.getMeta("addToHistory"), false);
    state = state.apply(tr);
  };
  sameSelection({ state: from }, { state, view: { dispatch, dom: document.createElement("div"), focus: () => assert.fail("focus") } });
  assert.deepEqual(state.selection.toJSON(), { type: "text", anchor: 3, head: 5 });
});

test("a tracked replacement: the old text and the new one", () => {
  const node = (text: string, ...marks: [string, string][]) => ({ isText: true, text, marks: marks.map(([name, id]) => ({ type: { name }, attrs: { id } })) });
  const doc: Marked = { descendants: (look) => [node("Delta "), node("Eps", ["trackDelete", "1"]), node("ilon", ["bold", ""], ["trackDelete", "1"]), node("NEUWORT", ["trackInsert", "1"]), node("Theta", ["trackDelete", "2"])].forEach(look) };
  assert.deepEqual(replaced(doc, "1"), { deletedText: "Epsilon", insertedText: "NEUWORT" });
  assert.equal(replaced(doc, "2"), null);
});

test("days are the ones where the person is", async (t) => {
  const night = Date.parse("2026-12-26T23:10:00Z");
  assert.equal(localDay(night, "de-DE", true), "27. Dezember 2026");
  assert.equal(localDay(night, "de-DE", true, "UTC"), "26. Dezember 2026");
  t.mock.timers.enable({ apis: ["Date"], now: night });
  const { newOfficeFile } = await import("../modules/files/office-client");
  await newOfficeFile({ pageId: "p" }, "sheet", "Rechnung", "invoice");
  assert.equal(sent?.today, "2026-12-27");
});
