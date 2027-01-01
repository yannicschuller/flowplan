// People mentioned in a text one reads are buttons for their card (#2081,
// lib/person-mention-buttons.ts, components/person-mentions.ts).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser"])
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
after(async () => {
  await win.happyDOM.close();
});

const ada = "11111111-1111-4111-8111-111111111111";
const gone = "22222222-2222-4222-8222-222222222222";
const html = `<p><span data-mention="${ada}">@Ada</span> und <span data-mention="${gone}">@Weg</span></p><ul><li><p><span data-mention="${ada}">@Ada</span></p></li></ul>`;
const buttons = (root: Element) => [...root.querySelectorAll("span[data-mention]")].map((el) => [el.getAttribute("role"), el.getAttribute("tabindex")]);
const button = ["button", "0"];
const text = [null, null];

test("in the editor: the mentions of members, only while the text is read", async () => {
  const { Editor } = await import("@tiptap/core");
  const { documentExtensions } = await import("../lib/document-schema");
  const { PersonMentionButtons } = await import("../lib/person-mention-buttons");
  const { mentionPeople, PERSON_BUTTON, setMentionPeople } = await import("../components/person-mentions");
  setMentionPeople([ada]);
  const element = win.document.createElement("div");
  win.document.body.append(element);
  const editor = new Editor({
    element: element as unknown as HTMLElement,
    extensions: [...documentExtensions, PersonMentionButtons.configure({ people: mentionPeople, attributes: PERSON_BUTTON })],
    content: html,
  });
  assert.deepEqual(buttons(editor.view.dom), [text, text, text]);
  editor.setEditable(false);
  assert.deepEqual(buttons(editor.view.dom), [button, text, button]);
  editor.setEditable(true);
  assert.deepEqual(buttons(editor.view.dom), [text, text, text]);
  editor.destroy();
});

test("in plain HTML: none inside a link", async () => {
  const { markPeople, setMentionPeople } = await import("../components/person-mentions");
  setMentionPeople([ada]);
  const root = document.createElement("div");
  root.innerHTML = `${html}<a href="/x"><span data-mention="${ada}">@Ada</span></a>`;
  markPeople(root);
  assert.deepEqual(buttons(root), [button, text, button, text]);
});
