// A database made right in the page (modules/databases/ui/new-database-block.tsx): the
// block with the chosen view at the caret, the keys typed meanwhile in its
// title, Enter back into the text; refused, the words stay in the text.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import type { SubPageCreator } from "../modules/ui/ui/sub-page-create";
const views = [{ id: "table", type: "table" }, { id: "board", type: "board", groupBy: "status" }].map((v) => ({ ...v, name: v.type, filters: [], sorts: [] }));
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest() {
      return new win.Response(JSON.stringify({ database: { views } }), { headers: { "content-type": "application/json" } });
    },
  } } },
});
const browser = {
  window: win, document: win.document, navigator: win.navigator, location: win.location, localStorage: win.localStorage, fetch: win.fetch.bind(win),
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, HTMLTextAreaElement: win.HTMLTextAreaElement, HTMLIFrameElement: win.HTMLIFrameElement,
  Event: win.Event, CustomEvent: win.CustomEvent, KeyboardEvent: win.KeyboardEvent, InputEvent: win.InputEvent, MutationObserver: win.MutationObserver, DOMParser: win.DOMParser,
  getComputedStyle: win.getComputedStyle.bind(win), getSelection: win.getSelection.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win), innerHeight: win.innerHeight, innerWidth: win.innerWidth,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(async () => {
  await win.happyDOM.close();
});
const { Editor } = await import("@tiptap/core");
const { default: StarterKit } = await import("@tiptap/starter-kit");
const { LinkedDatabase } = await import("../modules/document-model/document-schema");
const { setSubPageCreator } = await import("../modules/ui/ui/sub-page-create");
const { insertNewDatabase, NewDatabaseTitle, freshDatabase } = await import("../modules/databases/ui/new-database-block");
const { createElement, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const type = (text: string) => {
  for (const key of text) (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
};
const setup = (made: { id: string; title: string } | null) => {
  document.body.innerHTML = "";
  const element = document.createElement("div");
  document.body.append(element);
  const asked: (Parameters<SubPageCreator["create"]> | Parameters<SubPageCreator["rename"]>)[] = [];
  setSubPageCreator({
    create: async (...args) => {
      asked.push(args);
      type("Spr");
      return made;
    },
    rename: async (...args) => {
      asked.push(args);
    },
    open: () => {},
  });
  const editor = new Editor({ element, extensions: [StarterKit, LinkedDatabase], content: "<p>Plan</p><p></p>" });
  editor.commands.setTextSelection(7);
  return { editor, asked };
};

test("the block shows the chosen view; its title takes the keys and is saved, Enter goes on below", async () => {
  const { editor, asked } = setup({ id: "db", title: "Ohne Titel" });
  await insertNewDatabase({ editor, pageId: "page", rowId: null, type: "board", save: async () => {}, onNoRoom: () => assert.fail() });
  assert.deepEqual(asked, [["page", null, "database"]]);
  const node = editor.state.doc.child(1);
  assert.equal(node.type.name, "linkedDatabase");
  assert.equal(node.attrs.source, "db");
  const [view, ...more] = JSON.parse(node.attrs.views);
  assert.deepEqual([view.type, view.groupBy, more.length], ["board", "status", 0]);
  assert.notEqual(view.id, "board");

  const host = document.createElement("div");
  document.body.append(host);
  const named: (string | null)[] = [];
  const root = createRoot(host);
  await act(async () => root.render(createElement(NewDatabaseTitle, { editor, block: node.attrs.id, onNamed: (name: string | null) => named.push(name), onError: () => {} })));
  const input = host.querySelector("input")!;
  assert.equal(input.value, "Spr");
  assert.equal(document.activeElement, input);
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  assert.deepEqual(named, ["Spr"], "once, not again when the field loses the focus");
  assert.deepEqual(asked.at(-1), ["db", "Spr"]);
  assert.equal(freshDatabase(node.attrs.id), undefined);
  editor.commands.insertContent("Danach");
  assert.deepEqual(editor.state.doc.lastChild!.textContent, "Danach");
  assert.equal(editor.state.doc.childCount, 3);
  await act(async () => root.unmount());
  editor.destroy();
});

test("refused: nothing is put in and the typed words stand in the text", async () => {
  const { editor } = setup(null);
  await insertNewDatabase({ editor, pageId: "page", rowId: null, type: "table", save: async () => {}, onNoRoom: () => assert.fail() });
  assert.deepEqual(editor.getText({ blockSeparator: "|" }), "Plan|Spr");
  editor.destroy();
});
