// The formula editor kept open by a conflict (components/math-editor.tsx):
// somebody else deleted or changed the formula while its draft was being
// typed. The draft belongs to that formula – a click on another one must
// not bring it there; a click on the changed one goes on with it.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeWindow, editorOf, type TestEditor } from "./helpers/document-editor";
import type { MathTarget } from "../components/math-editor";

const g = globalThis as Record<string, unknown>;
const win = g.window as Window & typeof globalThis;
for (const key of ["location", "sessionStorage", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement", "NodeFilter", "MouseEvent", "FocusEvent"]) g[key] ??= (win as unknown as Record<string, unknown>)[key];
g.matchMedia = win.matchMedia.bind(win);
g.IS_REACT_ACT_ENVIRONMENT = true;
after(() => closeWindow());

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MathEditorDialog } = await import("../components/math-editor");

const HTML = '<p>Eins <span data-math="a"></span> zwei <span data-math="b"></span></p>';
const formulas = (editor: TestEditor) => {
  const out: { pos: number; expression: string }[] = [];
  editor.state.doc.descendants((node, pos) => void (/^math/.test(node.type.name) && out.push({ pos, expression: node.attrs.expression })));
  return out;
};
// As the formula's node view asks: its place now, none once it is gone.
const target = (editor: TestEditor, expression: string) => ({ type: "mathInline" as const, expression, getPos: () => formulas(editor).find((f) => f.expression === expression)?.pos });
const wait = (ms = 0) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));

async function opened(editor: TestEditor, expression: string, first: MathTarget = target(editor, expression)) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let closed = 0;
  const show = (at: MathTarget) => act(async () => root.render(h(MathEditorDialog, { editor: editor as never, target: at, onClose: () => void closed++ })));
  await show(first);
  const field = () => host.querySelector("textarea")!;
  return {
    show,
    field,
    closed: () => closed,
    alert: () => host.querySelector('[role="alert"]')?.textContent || "",
    type: (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")!.set!.call(field(), value);
        field().dispatchEvent(new win.Event("input", { bubbles: true }));
      }),
    save: () => act(async () => host.querySelector("form")!.requestSubmit()),
    end: async () => {
      await act(async () => root.unmount());
      host.remove();
      editor.destroy();
    },
  };
}

test("the draft of a deleted formula never lands in the formula clicked next", async () => {
  const { editor } = editorOf(HTML);
  assert.deepEqual(formulas(editor).map((f) => f.expression), ["a", "b"]);
  const dialog = await opened(editor, "a");
  await dialog.type("a+1");
  const [first] = formulas(editor);
  await act(async () => editor.view.dispatch(editor.state.tr.delete(first.pos, first.pos + 1)));
  await dialog.save();
  assert.match(dialog.alert(), /inzwischen geändert oder gelöscht/);
  await dialog.show(target(editor, "b"));
  await wait();
  assert.equal(dialog.field().value, "a+1", "the draft stays to be copied");
  await dialog.save();
  assert.deepEqual(formulas(editor).map((f) => f.expression), ["b"]);
  assert.match(dialog.alert(), /inzwischen geändert oder gelöscht/);
  assert.equal(dialog.closed(), 0);
  await dialog.end();
});

// Opened with the keys (mathKeys), its target only knows where it was then.
test("nor in the one that moved to its place", async () => {
  const { editor } = editorOf('<p>Eins</p><div data-math="a"></div><div data-math="b"></div><p>zwei</p>');
  const at = formulas(editor)[0].pos;
  const block = (expression: string, getPos: () => number | undefined) => ({ type: "mathBlock" as const, expression, getPos });
  const dialog = await opened(editor, "a", block("a", () => at));
  await dialog.type("a+1");
  await act(async () => editor.view.dispatch(editor.state.tr.delete(at, at + 1)));
  await dialog.save();
  assert.deepEqual(formulas(editor), [{ pos: at, expression: "b" }]);
  await dialog.show(block("b", () => at));
  await wait();
  await dialog.save();
  assert.deepEqual(formulas(editor).map((f) => f.expression), ["b"]);
  assert.match(dialog.alert(), /inzwischen geändert oder gelöscht/);
  await dialog.end();
});

test("a formula changed meanwhile: opened again, the draft goes on from its current state", async () => {
  const { editor } = editorOf(HTML);
  const dialog = await opened(editor, "a");
  await dialog.type("a+1");
  const [first] = formulas(editor);
  await act(async () => editor.view.dispatch(editor.state.tr.setNodeMarkup(first.pos, undefined, { expression: "c" })));
  await dialog.save();
  assert.match(dialog.alert(), /inzwischen geändert oder gelöscht/);
  await dialog.show(target(editor, "c"));
  await wait();
  assert.equal(dialog.alert(), "");
  await dialog.save();
  assert.deepEqual(formulas(editor).map((f) => f.expression), ["a+1", "b"]);
  assert.equal(dialog.closed(), 1);
  await dialog.end();
});
