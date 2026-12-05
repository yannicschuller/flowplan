// #916: on Android the editor puts a zero-width space at both ends of the
// inline atoms that show words (page chips, mentions, status badges), so
// the keyboard does not take their text for the word being typed next to
// them (lib/ime-guard.ts). Only in the editor's DOM: reading such an
// element back (chips, mentions, badges) gives the same node as without.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const ANDROID = "Mozilla/5.0 (Linux; Android 15; 24072PX77G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
const win = new Window({ url: "https://flowplan.test/", settings: { navigator: { userAgent: ANDROID } } });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser"]) {
  if (!(key in g) || key === "navigator") {
    try {
      g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
    } catch {
      Object.defineProperty(g, key, { value: (win as unknown as Record<string, unknown>)[key], configurable: true });
    }
  }
}
after(async () => {
  await win.happyDOM.close();
});

test("Android is told apart by its user agent (browser and app web view)", async () => {
  const { androidKeyboard } = await import("../lib/ime-guard");
  assert.equal(androidKeyboard(ANDROID), true);
  assert.equal(androidKeyboard(`${ANDROID} FlowplanMobile/1.0`), true);
  assert.equal(androidKeyboard("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"), false);
  assert.equal(androidKeyboard("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"), false);
});

test("the guards go at both ends once, and come off the text again", async () => {
  const { addImeGuards, withoutImeGuards, IME_GUARD } = await import("../lib/ime-guard");
  const a = win.document.createElement("a") as unknown as HTMLElement;
  a.append("Glossary");
  addImeGuards(a);
  addImeGuards(a);
  assert.equal(a.textContent, `${IME_GUARD}Glossary${IME_GUARD}`);
  assert.equal(a.childNodes.length, 3);
  assert.equal(withoutImeGuards(a.textContent!), "Glossary");
  const empty = win.document.createElement("span") as unknown as HTMLElement;
  addImeGuards(empty);
  assert.equal(empty.childNodes.length, 2);
});

test("a guarded chip, mention and badge read back as the same nodes", async () => {
  const { chipFromElement } = await import("../lib/page-chip");
  const page = "0b6c3f6e-3c1d-4d7e-9a43-6d2b8f1e2a10";
  const chip = (text: string) => {
    const a = win.document.createElement("a");
    a.setAttribute("href", `/#page=${page}`);
    a.textContent = text;
    return chipFromElement(a as unknown as Parameters<typeof chipFromElement>[0]);
  };
  assert.deepEqual(chip("​Glossary​"), { href: `/#page=${page}`, title: "Glossary" });
  assert.deepEqual(chip("Glossary"), { href: `/#page=${page}`, title: "Glossary" });
  // A chip without a title is stored as one zero-width space: unchanged.
  assert.deepEqual(chip("​"), { href: `/#page=${page}`, title: "​" });

  const { getSchema } = await import("@tiptap/core");
  const { DOMParser: PMDOMParser } = await import("@tiptap/pm/model");
  const { documentExtensions } = await import("../lib/document-schema");
  const schema = getSchema(documentExtensions);
  const html = win.document.createElement("div");
  html.innerHTML = `<p><span data-mention="u1" class="mention">​@Ada​</span> <span data-status-badge="green">​Fertig​</span></p>`;
  const doc = PMDOMParser.fromSchema(schema).parse(html as unknown as HTMLElement);
  const nodes: Record<string, unknown>[] = [];
  doc.descendants((node) => {
    if (node.type.name === "mention" || node.type.name === "statusBadge") nodes.push({ type: node.type.name, ...node.attrs });
  });
  assert.deepEqual(nodes, [
    { type: "mention", userId: "u1", label: "Ada" },
    { type: "statusBadge", text: "Fertig", color: "green" },
  ]);
});

test("on Android the editor draws mentions and badges with the guards; their HTML stays as it was", async () => {
  const { Editor } = await import("@tiptap/core");
  const { documentExtensions } = await import("../lib/document-schema");
  const { ImeGuards, IME_GUARD } = await import("../lib/ime-guard");
  const element = win.document.createElement("div");
  win.document.body.appendChild(element);
  const content = `<p>Hallo <span data-mention="u1" class="mention">@Ada</span> <span data-status-badge="green">Fertig</span></p>`;
  const editor = new Editor({ element: element as unknown as HTMLElement, extensions: [...documentExtensions, ImeGuards], content });
  const mention = element.querySelector("span[data-mention]")!;
  const badge = element.querySelector("span[data-status-badge]")!;
  assert.equal(mention.textContent, `${IME_GUARD}@Ada${IME_GUARD}`);
  assert.equal(mention.getAttribute("contenteditable"), "false");
  assert.equal(badge.textContent, `${IME_GUARD}Fertig${IME_GUARD}`);
  assert.ok(!editor.getHTML().includes(IME_GUARD), editor.getHTML());
  assert.equal(editor.state.doc.textContent.includes(IME_GUARD), false);
  editor.destroy();
});
