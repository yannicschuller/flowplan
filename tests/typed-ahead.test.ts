// From "Neue Seite" to writing (modules/editor-kit/typed-ahead.ts): what is typed while the
// page is created and opens goes into the first line of the text, or into
// the title of a page without a name – nothing in front of it, nothing lost.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "HTMLTextAreaElement", "Element", "Event", "KeyboardEvent", "InputEvent", "getComputedStyle", "MutationObserver", "DOMParser", "getSelection", "innerHeight", "innerWidth"]) {
  const value = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
  Object.defineProperty(g, key, { configurable: true, writable: true, value });
}
g.requestAnimationFrame ??= (fn: () => void) => setTimeout(fn, 0);
after(async () => {
  await win.happyDOM.close();
});
const { addTyped, firstLine, textLoaded, typeAhead, typedKey } = await import("../modules/editor-kit/typed-ahead");
const { Editor } = await import("@tiptap/core");
const { default: StarterKit } = await import("@tiptap/starter-kit");

const type = (text: string) => {
  for (const key of text) (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: key === "\n" ? "Enter" : key, bubbles: true, cancelable: true }));
};
const settle = () => new Promise((r) => setTimeout(r, 80));
const page = (title: string, content?: string) => {
  document.querySelector(".np-dialog")?.remove();
  const main = document.createElement("main");
  main.innerHTML = '<textarea class="page-title"></textarea><div class="host"></div>';
  document.body.append(main);
  const field = main.querySelector("textarea")!;
  field.value = title;
  const editor = content === undefined ? null : new Editor({ element: main.querySelector<HTMLElement>(".host")!, extensions: [StarterKit], content });
  return { field, editor };
};
beforeEach(() => {
  document.body.innerHTML = '<div class="np-dialog"><input value="Einkauf"></div>';
  document.querySelector("input")!.focus();
});

test("a key adds a character, a line or takes one away; shortcuts and compositions are no typing", () => {
  const key = (key: string, more = {}) => typedKey({ key, ctrlKey: false, metaKey: false, isComposing: false, ...more });
  assert.equal(key("a"), "a");
  assert.equal(key("👍"), "👍");
  assert.equal(key("Enter"), "\n");
  assert.equal(key("n", { ctrlKey: true }), null);
  assert.equal(key("@", { ctrlKey: true, getModifierState: (k: string) => k === "AltGraph" }), "@");
  for (const other of ["Escape", "Tab", "ArrowDown", "Shift", "Dead"]) assert.equal(key(other), null, other);
  assert.equal(key("a", { isComposing: true }), null);
  assert.equal(["a", "b", "\b", "c"].reduce(addTyped, ""), "ac");
});

test("with a name: the words typed meanwhile stand in the first line of the text", async () => {
  const ahead = typeAhead();
  type("Milch");
  let shown = false;
  ahead.into("text", () => shown);
  type(" und");
  const { field, editor } = page("Einkauf", "<p></p>");
  shown = true;
  await settle();
  type(" Brot\nEier");
  assert.equal(editor!.getText(), "", "the text has not loaded yet");
  textLoaded(editor!.view.dom);
  await settle();
  assert.equal(editor!.getHTML(), "<p>Milch und Brot</p><p>Eier</p>");
  assert.equal(field.value, "Einkauf");
  assert.equal(document.activeElement, editor!.view.dom);
  editor!.destroy();
});

test("typed markdown still becomes a list", async () => {
  const ahead = typeAhead();
  type("- Milch");
  const { editor } = page("Einkauf", "<p></p>");
  textLoaded(editor!.view.dom);
  ahead.into("text", () => true);
  await settle();
  assert.match(editor!.getHTML(), /^<ul><li><p>Milch<\/p><\/li><\/ul>/);
  editor!.destroy();
});

test("without a name the title is replaced; with one, on a page without text, it goes on at its end", async () => {
  let ahead = typeAhead();
  type("Reise");
  let { field } = page("Ohne Titel");
  const inputs: string[] = [];
  field.addEventListener("input", () => inputs.push(field.value));
  ahead.into("title", () => true);
  await settle();
  assert.equal(field.value, "Reise");
  assert.deepEqual(inputs, ["Reise"], "saved like typing");
  document.querySelector("main")!.remove();
  ahead = typeAhead();
  ({ field } = page("Aufgaben"));
  ahead.into("title-end", () => true);
  await settle();
  assert.equal(document.activeElement, field);
  assert.deepEqual([field.selectionStart, field.selectionEnd], [8, 8]);
});

test("a press elsewhere, another page and a page not created let the keys go", async () => {
  let ahead = typeAhead();
  type("ab");
  const { field, editor } = page("Einkauf", "<p></p>");
  textLoaded(editor!.view.dom);
  const other = document.createElement("input");
  document.body.append(other);
  other.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  other.focus();
  ahead.into("text", () => true);
  await settle();
  assert.equal(document.activeElement, other, "the caret stays where the person went");
  assert.equal(editor!.getText(), "ab", "and nothing is lost");
  editor!.destroy();
  ahead = typeAhead();
  ahead.into("title", () => null);
  const event = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
  field.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
  ahead = typeAhead();
  type("zu");
  assert.equal(ahead.cancel(), "zu");
});

test("writing starts at the first empty line, never in front of text", () => {
  const editor = new Editor({ element: document.createElement("div"), extensions: [StarterKit], content: "<h2>Ziel</h2><p></p><p>Rest</p>" });
  assert.equal(firstLine(editor.state.doc), 7);
  editor.commands.setContent("<h2>Ziel</h2><p>Rest</p>");
  assert.equal(firstLine(editor.state.doc), 5);
  editor.destroy();
});

test("the search opened meanwhile keeps what is typed into it, and the caret", async () => {
  const ahead = typeAhead();
  type("Mil");
  const { editor } = page("Einkauf", "<p></p>");
  const search = document.createElement("input");
  document.body.append(search);
  search.focus();
  const kept: boolean[] = [];
  search.addEventListener("keydown", (event) => kept.push(!event.defaultPrevented));
  type("Rom");
  const insert = new InputEvent("beforeinput", { inputType: "insertText", data: "x", bubbles: true, cancelable: true });
  search.dispatchEvent(insert);
  assert.deepEqual([kept, insert.defaultPrevented], [[true, true, true], false]);
  textLoaded(editor!.view.dom);
  ahead.into("text", () => true);
  await settle();
  assert.equal(editor!.getText(), "Mil");
  assert.equal(document.activeElement, search);
  editor!.destroy();
});
