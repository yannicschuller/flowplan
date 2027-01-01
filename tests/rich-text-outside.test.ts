// The small editors of formatted text while something changes around them:
// another person's text in a workflow's message field, also with the caret
// in it (it stayed hidden there, and the next letter wrote the old text back
// over it), and the error under a field, which the field itself names for
// screen readers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import type { Editor } from "@tiptap/react";

registerHooks({
  resolve: (specifier, context, next) => (specifier === "next/error" ? { url: "stub:next-error", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => {
    const source = url === "stub:next-error" ? "export const catchError = (view) => view; export default null;" : /\.css(\?|$)/.test(url) ? "" : null;
    return source === null ? next(url, context) : { format: "module", shortCircuit: true, source };
  },
});
const win = new Window({ url: "https://flowplan.test/" });
const NAMES = ["localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "SVGElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMRect", "DOMParser"] as const;
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  location: win.location,
  ...Object.fromEntries(NAMES.map((name) => [name, win[name]])),
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
});
const React = await import("react");
const { createElement: h, useState } = React;
const { createRoot } = await import("react-dom/client");
const { default: RichTextEditor } = await import("../components/rich-text-editor");
const { default: FormRichAnswerEditor } = await import("../components/form-rich-answer-editor");
const { NotifyMessageInput } = await import("../components/workflow/notify-message-input");

const drawn = () => new Promise((done) => setTimeout(done, 60));
async function until(done: () => boolean) {
  for (const end = Date.now() + 20_000; !done() && Date.now() < end; ) await drawn();
}
async function mount(element: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(element);
  await until(() => !!(host.querySelector(".ProseMirror") as unknown as { editor?: Editor } | null)?.editor);
  await drawn();
  const field = host.querySelector<HTMLElement>(".ProseMirror")!;
  return { host, field, editor: (field as unknown as { editor: Editor }).editor, root };
}
const type = (editor: Editor, text: string) => editor.view.dispatch(editor.state.tr.insertText(text));

// The message of a shared draft: `set` is another person's change.
async function shared(commit: "change" | "blur", first: string) {
  let set: (value: string) => void = () => {};
  const draft = { value: first };
  function Draft() {
    const [value, setValue] = useState(first);
    draft.value = value;
    set = setValue;
    return h(RichTextEditor, { value, onChange: setValue, commit, multiline: true, formats: "notify", label: "Nachricht" });
  }
  const view = await mount(h(Draft));
  return {
    ...view,
    draft,
    other: async (text: string) => {
      set(text);
      await drawn();
    },
    focus: async () => {
      view.field.focus();
      await until(() => view.editor.isFocused);
    },
    leave: async () => {
      view.field.blur();
      await until(() => !view.editor.isFocused);
      await drawn();
    },
  };
}

test("another person's text shows in a field that only has the caret, and the next letter goes into it", async () => {
  const view = await shared("change", "Bitte prüfen");
  await view.focus();
  view.editor.commands.setTextSelection(6);
  await view.other("Bitte heute prüfen");
  assert.equal(view.editor.getText(), "Bitte heute prüfen");
  assert.equal(view.editor.isFocused, true);
  assert.equal(view.editor.state.selection.from, 6, "the caret stays");
  type(view.editor, " doch");
  await drawn();
  assert.equal(view.draft.value, "Bitte doch heute prüfen");
  view.root.unmount();
});

test("text that comes while typing waits until the caret leaves, unless more was typed since", async () => {
  const view = await shared("change", "Eins");
  await view.focus();
  view.editor.commands.setTextSelection(5);
  type(view.editor, " zwei");
  await drawn();
  await view.other("Drei");
  assert.equal(view.editor.getText(), "Eins zwei", "not under the typing hands");
  // A key that writes nothing (an arrow, Tab) sends nothing either.
  view.field.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await drawn();
  assert.equal(view.draft.value, "Drei", "nothing is written back");
  view.editor.commands.setTextSelection(3);
  await view.leave();
  assert.equal(view.editor.getText(), "Drei");
  assert.equal(view.draft.value, "Drei");
  assert.equal(view.editor.state.selection.from, 3, "a placeholder picked now goes where the caret was");

  await view.focus();
  view.editor.commands.setTextSelection(5);
  type(view.editor, " vier");
  await drawn();
  await view.other("Fünf");
  type(view.editor, "!");
  await drawn();
  await view.leave();
  assert.equal(view.editor.getText(), "Drei vier!", "what was typed last stays");
  assert.equal(view.draft.value, "Drei vier!");
  view.root.unmount();
});

test("a cell saved on leaving keeps what was typed when another value came meanwhile", async () => {
  const view = await shared("blur", "Eins");
  await view.focus();
  view.editor.commands.setTextSelection(5);
  type(view.editor, " zwei");
  await view.other("Drei");
  assert.equal(view.editor.getText(), "Eins zwei");
  await view.leave();
  assert.equal(view.draft.value, "Eins zwei");
  assert.equal(view.editor.getText(), "Eins zwei");
  view.root.unmount();
});

test("the message field of a workflow names its hint, and its error once there is one", async () => {
  const picker = { graph: { nodes: [], edges: [] }, node: null, ws: { fields: new Map(), pages: [], members: [], spaces: [] } } as never;
  function Panel() {
    const [value, setValue] = useState("Hallo");
    return h(NotifyMessageInput, { value, onChange: setValue, label: "Nachricht", picker, members: [] });
  }
  const view = await mount(h(Panel));
  const described = () => document.getElementById(view.field.getAttribute("aria-describedby")!)!;
  assert.match(described().className, /wf-notify-hint/);
  assert.equal(view.field.hasAttribute("aria-invalid"), false);
  view.editor.commands.setTextSelection(6);
  type(view.editor, " {{Gibt es nicht}}");
  await until(() => !!view.host.querySelector(".wf-field-error"));
  await drawn();
  assert.match(described().className, /wf-field-error/);
  assert.equal(described().getAttribute("role"), "alert");
  assert.equal(view.field.getAttribute("aria-invalid"), "true");
  view.root.unmount();
});

test("a formatted form answer names the error that came after it was drawn", async () => {
  let fail: (id?: string) => void = () => {};
  function Question() {
    const [error, setError] = useState<string>();
    fail = setError;
    return h(FormRichAnswerEditor, { value: "", onChange: () => {}, label: "Beschreibung", pictures: false, describedBy: error });
  }
  const view = await mount(h(Question));
  assert.equal(view.field.hasAttribute("aria-describedby"), false);
  fail("question-a-error");
  await until(() => view.field.hasAttribute("aria-describedby"));
  assert.equal(view.field.getAttribute("aria-describedby"), "question-a-error");
  fail(undefined);
  await until(() => !view.field.hasAttribute("aria-describedby"));
  assert.equal(view.field.hasAttribute("aria-describedby"), false);
  assert.equal(view.field.getAttribute("aria-label"), "Beschreibung");
  view.root.unmount();
});
