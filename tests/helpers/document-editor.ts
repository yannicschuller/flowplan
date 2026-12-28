// A document editor without a browser (happy-dom): the document's own
// extensions with Yjs and its undo history, keys pressed through the same
// handlers as in the page, and a second person on the same document.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import * as Y from "yjs";
import type { Node as PMNode } from "@tiptap/pm/model";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-document-editor-"));
process.env.APP_URL = "https://flowplan.example.test";
const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
const NEEDED = ["document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser", "KeyboardEvent", "Range", "ResizeObserver", "IntersectionObserver", "localStorage", "CustomEvent", "Event", "ClipboardEvent"];
g.window ??= win;
for (const key of NEEDED) if (!(key in g)) g[key] = (win as unknown as Record<string, unknown>)[key];
g.requestAnimationFrame ??= (run: () => void) => setTimeout(run, 0);
g.cancelAnimationFrame ??= (id: number) => clearTimeout(id);
export const closeWindow = () => win.happyDOM.close();

const { Editor } = await import("@tiptap/core");
const Collaboration = (await import("@tiptap/extension-collaboration")).default;
const { yUndoPluginKey } = await import("@tiptap/y-tiptap");
const { TextSelection, NodeSelection } = await import("@tiptap/pm/state");
const { documentExtensions } = await import("../../lib/document-schema");
const { BlockShortcuts, PlainNewLine } = await import("../../lib/block-shortcuts");
const { ColumnKeys } = await import("../../lib/columns-block");
const { HeadingFolds } = await import("../../lib/heading-folds-plugin");
const { RemoteSelection } = await import("../../lib/remote-selection");
const { htmlState } = await import("../../lib/document-server");

export type TestEditor = InstanceType<typeof Editor>;
export function open(doc: Y.Doc): TestEditor {
  const element = win.document.createElement("div");
  win.document.body.appendChild(element);
  return new Editor({
    element: element as unknown as HTMLElement,
    extensions: [...documentExtensions, BlockShortcuts, PlainNewLine, ColumnKeys, RemoteSelection, HeadingFolds.configure({ pageId: "p", rowId: null, enabled: true }), Collaboration.configure({ document: doc })],
  });
}
export function editorOf(html: string) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  const editor = open(doc);
  return { editor, doc, undo: yUndoPluginKey.getState(editor.state)!.undoManager };
}
// Someone else on the same document: their changes arrive as in the app.
export function otherPerson(doc: Y.Doc) {
  const theirs = new Y.Doc();
  Y.applyUpdate(theirs, Y.encodeStateAsUpdate(doc));
  theirs.on("update", (update: Uint8Array, origin: unknown) => origin !== "sync" && Y.applyUpdate(doc, update, "remote"));
  doc.on("update", (update: Uint8Array, origin: unknown) => origin !== "remote" && Y.applyUpdate(theirs, update, "sync"));
  return open(theirs);
}
export const press = (editor: TestEditor, key: string, mods: { shiftKey?: boolean; ctrlKey?: boolean } = {}) =>
  !!editor.view.someProp("handleKeyDown", (f) => f(editor.view, new win.KeyboardEvent("keydown", { key, ...mods }) as unknown as KeyboardEvent));

// The caret `offset` characters into the text `text` (its end without one).
export function caretIn(editor: TestEditor, text: string, offset = text.length) {
  const at = placeOf(editor.state.doc, text);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at + offset)));
}
export function placeOf(doc: PMNode, text: string) {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(text)) at = pos + node.text!.indexOf(text);
  });
  if (at < 0) throw new Error(`"${text}" is not in the document`);
  return at;
}
export function positionOf(doc: PMNode, type: string, nth = 0) {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === type) found.push(pos);
  });
  return found[nth] ?? -1;
}
export const selectNode = (editor: TestEditor, pos: number) => editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));

// "paragraph(a) | toggle«T»(paragraph(b))"
export function outline(doc: PMNode): string {
  const walk = (node: PMNode): string => {
    if (node.isText) return node.text!;
    if (node.isInline) return `<${node.type.name}>`;
    const inner: string[] = [];
    node.forEach((child) => {
      inner.push(walk(child));
    });
    const title = "title" in node.attrs && !node.isAtom ? `«${node.attrs.title}»` : "";
    return `${node.type.name}${title}(${inner.join(node.inlineContent ? "" : ", ")})`;
  };
  return doc.content.content.map(walk).join(" | ");
}
// A letter through the handlers of the page (input rules, menus), else typed.
export function typeText(editor: TestEditor, text: string) {
  for (const letter of text) {
    const { from, to } = editor.state.selection;
    const insert = () => editor.state.tr.insertText(letter, from, to);
    if (!editor.view.someProp("handleTextInput", (f) => f(editor.view, from, to, letter, insert))) editor.view.dispatch(insert());
  }
}
