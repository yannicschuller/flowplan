// What reaches a toggle's title without a key: ↵ of an on-screen keyboard.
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
