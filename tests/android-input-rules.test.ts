// The "[] " task shortcut and the Markdown shortcuts with Android's
// on-screen keyboards (#207): the text arrives inside an IME composition,
// where input rules wait, and they run when the composition ends.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser"] as const) {
  if (!(key in globalThis)) Object.assign(globalThis, { [key]: key === "window" ? win : win[key] });
}
after(async () => {
  await win.happyDOM.close();
});

const taskItem = z.object({ attrs: z.object({ checked: z.boolean() }) });

async function editorWith(text: string, composing: boolean) {
  const { Editor } = await import("@tiptap/core");
  const { documentExtensions } = await import("../modules/document-model/document-schema");
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({ element, extensions: documentExtensions, content: "<p></p>" });
  const view = editor.view;
  if (!("input" in view && view.input instanceof Object && "composing" in view.input)) throw new Error("Missing composition state");
  const { input } = view;
  // As ProseMirror reads text typed into the page: handleTextInput, then
  // the plain insertion when no handler took it.
  input.composing = composing;
  const from = view.state.selection.from;
  const handled = view.someProp("handleTextInput", (f) => f(view, from, from, text, () => view.state.tr.insertText(text, from, from)));
  if (!handled) view.dispatch(view.state.tr.insertText(text, from, from));
  if (composing) {
    // Inside the composition the rule waits.
    assert.equal(editor.getJSON().content?.[0]?.type, "paragraph");
    input.composing = false;
    view.dom.dispatchEvent(new window.Event("compositionend"));
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const json = editor.getJSON();
  editor.destroy();
  return json.content?.[0];
}

test("“[] ” typed in a composition starts a task when the composition ends, as when typed key by key", async () => {
  for (const composing of [false, true]) {
    const block = await editorWith("[] ", composing);
    assert.equal(block?.type, "taskList", `composing: ${composing}`);
    assert.equal(taskItem.parse(block?.content?.[0]).attrs.checked, false);
    const done = await editorWith("[x] ", composing);
    assert.equal(done?.type, "taskList");
    assert.equal(taskItem.parse(done?.content?.[0]).attrs.checked, true);
  }
});

test("Markdown shortcuts typed in a composition apply when it ends", async () => {
  assert.equal((await editorWith("# ", true))?.type, "heading");
  assert.equal((await editorWith("- ", true))?.type, "bulletList");
  assert.equal((await editorWith("1. ", true))?.type, "orderedList");
  assert.equal((await editorWith("> ", true))?.type, "blockquote");
});
