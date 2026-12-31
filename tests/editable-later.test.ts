// A document opened for reading and then written in (#1991) is drawn as one
// opened for writing, and the other way round: what an extension chose once,
// when the editor was made, stayed as it was.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "HTMLDetailsElement", "HTMLButtonElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser", "KeyboardEvent", "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "matchMedia", "CustomEvent", "Event", "ResizeObserver", "IntersectionObserver"])
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
after(async () => {
  await win.happyDOM.close();
});

async function open(html: string, editable: boolean) {
  const { Editor } = await import("@tiptap/core");
  const Collaboration = (await import("@tiptap/extension-collaboration")).default;
  const Y = await import("yjs");
  const { htmlState } = await import("../lib/document-server");
  const { documentExtensions } = await import("../lib/document-schema");
  const { mathNodeViews } = await import("../components/math-editor");
  const { mermaidNodeView } = await import("../components/mermaid-editor");
  const { Footnote } = await import("../lib/footnotes");
  const { DateChip } = await import("../lib/date-chip-node");
  const { TaskDue } = await import("../lib/task-due-plugin");
  // The views of components/editor.tsx in place of the plain nodes.
  const own = [...mathNodeViews(() => {}), mermaidNodeView(() => {}), Footnote.configure({ edit: () => {} }), DateChip.configure({ onOpen: () => {} }), TaskDue.configure({ person: () => null })];
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  const element = win.document.createElement("div");
  win.document.body.appendChild(element);
  const editor = new Editor({
    element: element as unknown as HTMLElement,
    editable,
    extensions: [...documentExtensions.filter((e) => !own.some((o) => o.name === e.name)), ...own, Collaboration.configure({ document: doc })],
  });
  await new Promise((done) => setTimeout(done, 50));
  return { editor, element };
}
const plugins = (editor: import("@tiptap/core").Editor) => editor.state.plugins.map((p) => (p as unknown as { key: string }).key.replace(/\$\d*$/, ""));

const CONTENT: Record<string, string> = {
  table: "<table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>",
  formula: '<p>Text <span data-math="x^2"></span></p><div data-math="y"></div>',
  mermaid: '<div data-mermaid="graph TD; A-->B"></div>',
  footnote: '<p>Text<sup data-footnote="Anmerkung"></sup></p>',
  "date chip": '<p>Am <time data-date-chip datetime="2026-10-27">27.10.2026</time></p>',
  task: '<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2026-10-27"><p>Aufgabe</p></li></ul>',
  toggle: "<details open><summary>Titel</summary><p>Text</p></details>",
  tabs: '<div data-tabs><section data-tab data-title="Eins"><p>1</p></section><section data-tab data-title="Zwei"><p>2</p></section></div>',
  columns: '<div data-columns><div data-column><p>1</p></div><div data-column><p>2</p></div></div>',
};
for (const [name, html] of Object.entries(CONTENT))
  test(`${name}: read first, then written in, is as if opened for writing`, async () => {
    const write = await open(html, true),
      read = await open(html, false);
    const now = (e: typeof write) =>
      e.element.innerHTML
        .replace(/ id="[^"]*"| (aria-controls|aria-labelledby)="[^"]*"/g, "")
        // A toggle's title: "false" or nothing, its summary says no anyway.
        .replace('Block" contenteditable="false"', 'Block"');
    const writing = now(write),
      reading = now(read);
    // Tiptap's own list of plugins depends on it: columnResizing (tables).
    assert.deepEqual(name === "table" ? plugins(read.editor) : [], name === "table" ? plugins(write.editor) : []);
    read.editor.setEditable(true);
    write.editor.setEditable(false);
    assert.equal(now(read), writing);
    assert.equal(now(write), reading);
    read.editor.destroy();
    write.editor.destroy();
  });
