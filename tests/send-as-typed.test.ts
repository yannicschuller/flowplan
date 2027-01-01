// The send button pressed before React has drawn the last letters (Firefox:
// "Follow-up task" was sent as "Follow-"): what goes out is what the editor
// says. ProseMirror reads typed text outside of any event, so React may draw
// it later than the click; and that older drawing must not go back into the
// editor either.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import type { Editor } from "@tiptap/react";
import type { CommentNode } from "../lib/comment-content";

registerHooks({
  resolve: (specifier, context, next) => (specifier === "next/error" ? { url: "stub:next-error", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => {
    const source = url === "stub:next-error" ? "export const catchError = (view) => view; export default null;" : url.endsWith(".css") ? "" : null;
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
const { CommentComposer } = await import("../components/comment-composer");
const { default: FormRichAnswerEditor } = await import("../components/form-rich-answer-editor");
const { default: RichTextEditor } = await import("../components/rich-text-editor");

// Without act(): React draws when it finds time, as in the browser.
const drawn = () => new Promise((done) => setTimeout(done, 60));
// On a loaded machine that takes longer: until it is there.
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
  const editor = (host.querySelector(".ProseMirror") as unknown as { editor: Editor }).editor;
  return { host, editor, root, press: () => host.querySelector<HTMLButtonElement>("button.send")!.click() };
}
const type = (editor: Editor, text: string) => editor.view.dispatch(editor.state.tr.insertText(text, editor.state.doc.content.size - 1));

test("a comment is sent as typed, also before its last letters are drawn", async () => {
  const sent: string[] = [];
  function Form() {
    const [draft, setDraft] = useState<{ body: string; content: CommentNode | null }>({ body: "", content: null });
    return h(
      "form",
      { onSubmit: (event: React.FormEvent) => (event.preventDefault(), sent.push(draft.body), setDraft({ body: "", content: null })) },
      h(CommentComposer, { ...draft, onChange: (body, content) => setDraft({ body, content }), label: "Kommentar", pageId: "p", attachments: false }),
      h("button", { className: "send" }),
    );
  }
  const view = await mount(h(Form));
  type(view.editor, "Follow-");
  await drawn();
  type(view.editor, "up task");
  view.press();
  assert.deepEqual(sent, ["Follow-up task"]);
  // Emptied after sending; the next one by the form alone (⌘ Enter).
  await drawn();
  await until(() => view.editor.getText() === "");
  assert.equal(view.editor.getText(), "");
  type(view.editor, "Second");
  view.host.querySelector("form")!.requestSubmit();
  assert.deepEqual(sent, ["Follow-up task", "Second"]);
  view.root.unmount();
});

test("a comment drawn late does not take back what was typed since; one from outside does", async () => {
  let set: (value: { body: string; content: CommentNode | null }) => void = () => {};
  const values: { body: string; content: CommentNode }[] = [];
  function Field() {
    const [draft, setDraft] = useState<{ body: string; content: CommentNode | null }>({ body: "", content: null });
    set = setDraft;
    return h(CommentComposer, { ...draft, onChange: (body, content) => void values.push({ body, content }), label: "Kommentar", pageId: "p", attachments: false });
  }
  const view = await mount(h(Field));
  type(view.editor, "Follow-");
  type(view.editor, "up task");
  const [first, whole] = values.slice(-2);
  assert.deepEqual([first.body, whole.body], ["Follow-", "Follow-up task"]);
  // The first letters are drawn only now.
  set(first);
  await drawn();
  await until(() => view.editor.getText() === "Follow-up task");
  assert.equal(view.editor.getText(), "Follow-up task");
  set(whole);
  await drawn();
  await until(() => view.editor.getText() === "Follow-up task");
  assert.equal(view.editor.getText(), "Follow-up task");
  // Emptied by the form, then put back after sending failed.
  set({ body: "", content: null });
  await drawn();
  await until(() => view.editor.getText() === "");
  assert.equal(view.editor.getText(), "");
  set(whole);
  await drawn();
  await until(() => view.editor.getText() === "Follow-up task");
  assert.equal(view.editor.getText(), "Follow-up task");
  view.root.unmount();
});

test("a formatted form answer is sent as typed", async () => {
  const sent: string[] = [];
  function Form() {
    const [value, setValue] = useState("");
    return h(
      "form",
      { onSubmit: (event: React.FormEvent) => (event.preventDefault(), sent.push(value)) },
      h(FormRichAnswerEditor, { value, onChange: setValue, label: "Antwort", pictures: false }),
      h("button", { className: "send" }),
    );
  }
  const view = await mount(h(Form));
  type(view.editor, "The whole answer");
  view.press();
  assert.deepEqual(sent, ["The whole answer"]);
  view.root.unmount();
});

test("a formatted text with a save button beside it is saved as typed", async () => {
  const saved: string[] = [];
  function Settings() {
    const [value, setValue] = useState("");
    return h("div", null, h(RichTextEditor, { value, onChange: setValue, commit: "change", label: "Beschreibung", formats: "form" }), h("button", { type: "button", className: "send", onClick: () => void saved.push(value) }));
  }
  const view = await mount(h(Settings));
  type(view.editor, "The whole text");
  view.press();
  assert.deepEqual(saved, ["The whole text"]);
  view.root.unmount();
});

test("a tick box right after typing is ticked, and the text is still sent whole", async () => {
  const saved: string[] = [];
  function Settings() {
    const [value, setValue] = useState("");
    const [on, setOn] = useState(false);
    return h(
      "div",
      null,
      h(RichTextEditor, { value, onChange: setValue, commit: "change", label: "Beschreibung", formats: "form" }),
      h("input", { type: "checkbox", checked: on, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setOn(event.target.checked) }),
      h("button", { type: "button", className: "send", onClick: () => void saved.push(`${value} ${on}`) }),
    );
  }
  const view = await mount(h(Settings));
  const box = view.host.querySelector<HTMLInputElement>("input[type=checkbox]")!;
  type(view.editor, "The whole text");
  box.click();
  await drawn();
  assert.equal(box.checked, true);
  view.press();
  assert.deepEqual(saved, ["The whole text true"]);
  view.root.unmount();
});
