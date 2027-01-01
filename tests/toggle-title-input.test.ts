// What reaches a toggle's title without a key: ↵ of an on-screen keyboard,
// the undo button of the toolbar.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser"]) {
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
}
if (!("requestAnimationFrame" in g)) g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
after(async () => {
  await win.happyDOM.close();
});

async function toggleEditor(title: string) {
  const { Editor } = await import("@tiptap/core");
  const { UndoRedo } = await import("@tiptap/extensions");
  const { documentExtensions } = await import("../lib/document-schema");
  const { NativeUndo } = await import("../lib/native-undo");
  const element = win.document.createElement("div");
  win.document.body.appendChild(element);
  const editor = new Editor({
    element: element as unknown as HTMLElement,
    extensions: [...documentExtensions, UndoRedo, NativeUndo],
    content: `<p>Eins</p><details><summary>${title}</summary><div><p>Innen</p></div></details>`,
  });
  const field = editor.view.dom.querySelector<HTMLElement>(".toggle-title")!;
  return { editor, field };
}
const beforeInput = (field: HTMLElement, inputType: string, data: string | null = null) => {
  const event = new win.InputEvent("beforeinput", { inputType, data, bubbles: true, cancelable: true } as never);
  field.dispatchEvent(event as unknown as Event);
  return event.defaultPrevented;
};

test("↵ of an on-screen keyboard in a toggle's title goes into the content, no second line in the title", async () => {
  for (const [type, data] of [["insertParagraph", null], ["insertLineBreak", null], ["insertText", "\n"]] as const) {
    const { editor, field } = await toggleEditor("Mein Titel");
    field.focus();
    assert.equal(beforeInput(field, type, data), true, type);
    editor.view.dispatch(editor.state.tr.insertText("Inhalt "));
    const toggle = editor.state.doc.child(1);
    assert.equal(toggle.attrs.title, "Mein Titel");
    assert.equal(toggle.textContent, "Inhalt Innen", type);
    editor.destroy();
  }
});

test("ordinary letters in a title are left to the browser", async () => {
  const { editor, field } = await toggleEditor("Mein Titel");
  assert.equal(beforeInput(field, "insertText", "a"), false);
  editor.destroy();
});

test("the toolbar's undo and redo in a title keep the caret there (iPhone: it went to the start of the page)", async () => {
  const { undoInTitle } = await import("../lib/toggle-view");
  const { editor, field } = await toggleEditor("Mein Titel");
  assert.equal(undoInTitle(editor.view, "undo"), false, "the focus is not in a title");
  field.focus();
  field.textContent = "Mein Titel ab";
  field.dispatchEvent(new win.InputEvent("input", { inputType: "insertText" }) as unknown as Event);
  const title = () => editor.state.doc.child(1).attrs.title;
  assert.equal(title(), "Mein Titel ab");
  for (const [step, text] of [["undo", "Mein Titel"], ["redo", "Mein Titel ab"]] as const) {
    assert.equal(undoInTitle(editor.view, step), true);
    assert.equal(title(), text);
    assert.equal(field.textContent, text);
    assert.equal(document.activeElement, field);
  }
  editor.destroy();
});

const input = (field: HTMLElement, init: object) => field.dispatchEvent(new win.InputEvent("input", { bubbles: true, ...init } as never) as unknown as Event);

test("a word still being composed is in the document already (Android: lost when the app was closed)", async () => {
  const { editor, field } = await toggleEditor("Mein");
  field.focus();
  const text = field.firstChild!;
  text.nodeValue = "Mein Wort";
  input(field, { inputType: "insertCompositionText", data: "Wort", isComposing: true });
  assert.equal(editor.state.doc.child(1).attrs.title, "Mein Wort");
  assert.equal(field.firstChild, text, "the word being composed is left alone");
  editor.destroy();
});

test("a line break that could not be prevented is taken out again and leads into the content", async () => {
  for (const [inputType, broken] of [["insertLineBreak", "Mein Titel\n"], ["insertCompositionText", "Mein Titel\n"], ["insertParagraph", "Mein Titel\n\n"]]) {
    const { editor, field } = await toggleEditor("Mein Titel");
    field.focus();
    const event = new win.InputEvent("beforeinput", { inputType, bubbles: true, cancelable: false } as never);
    field.dispatchEvent(event as unknown as Event);
    assert.equal(document.activeElement, field, "nothing yet");
    field.textContent = broken;
    input(field, { inputType, isComposing: true });
    editor.view.dispatch(editor.state.tr.insertText("Inhalt "));
    const toggle = editor.state.doc.child(1);
    assert.equal(toggle.attrs.title, "Mein Titel", inputType);
    assert.equal(toggle.textContent, "Inhalt Innen", inputType);
    editor.destroy();
  }
});

test("redo from a menu of the toolbar goes back into the title", async () => {
  const { undoInTitle } = await import("../lib/toggle-view");
  const { editor, field } = await toggleEditor("Mein Titel");
  const menu = win.document.createElement("button") as unknown as HTMLElement;
  document.body.appendChild(menu);
  field.focus();
  field.textContent = "Mein Titel ab";
  input(field, { inputType: "insertText" });
  assert.equal(undoInTitle(editor.view, "undo"), true);
  menu.focus();
  assert.equal(undoInTitle(editor.view, "redo"), true);
  assert.equal(field.textContent, "Mein Titel ab");
  assert.equal(document.activeElement, field);
  // The text had the focus since: its own history again.
  editor.view.dom.dispatchEvent(new win.Event("focusin", { bubbles: true }) as unknown as Event);
  menu.focus();
  editor.view.dom.dispatchEvent(new win.Event("focusin", { bubbles: true }) as unknown as Event);
  assert.equal(undoInTitle(editor.view, "undo"), false);
  menu.remove();
  editor.destroy();
});
