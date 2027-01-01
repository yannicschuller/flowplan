// Leaving an encrypted page while a file goes up asks first, as in other
// documents (components/encrypted-editor.tsx, components/editor-work.ts).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { Editor } from "@tiptap/core";

// Unlocked already: its key is in the test's hands.
registerHooks({
  resolve: (name, context, next) =>
    name === "./e2ee-store"
      ? { url: "data:text/javascript,export const spaceKey=()=>globalThis.testKey;export const openSpace=async()=>null;export const beforeLock=()=>()=>{}", shortCircuit: true }
      : next(name, context),
});
const { act, mount, server, until, win } = await import("./helpers/editor-page");
const g = globalThis as Record<string, unknown>;
g.history = win.history;
const { createElement } = await import("react");
const e2ee = await import("../lib/e2ee");
g.testKey = await e2ee.spaceKeyFromRaw(1, e2ee.randomBytes(32));
const { default: EncryptedEditor } = await import("../components/encrypted-editor");
const { currentToast } = await import("../components/toast");
const { mayLeave } = await import("../lib/leave-guard");

const PAGE = "10000000-0000-4000-8000-000000000001";
let asked: string[] = [],
  answer = false;
(win as unknown as { confirm: (text: string) => boolean }).confirm = (text) => (asked.push(text), answer);

async function uploading() {
  win.location.hash = `#page=${PAGE}`;
  [asked, answer] = [[], false];
  const errors: string[] = [];
  let arrive!: (response: Response) => void;
  server.answer = ({ path }) => {
    if (path.endsWith("/log")) return { updates: [], more: false, pending: 0 };
    if (path === "/api/upload") return new Promise((done) => (arrive = done));
  };
  const page = mount();
  await page.draw(createElement(EncryptedEditor, { pageId: PAGE, spaceId: "s", title: "Secret", editable: true, onStatus: () => {}, onError: (e) => void errors.push(e) }));
  // The caret set: the toolbar follows it.
  const { editor } = page.host.querySelector(".ProseMirror") as unknown as { editor: Editor };
  await act(async () => void editor.commands.setTextSelection(1));
  await until(() => assert.ok(page.host.querySelector("input[type=file]")));
  const input = page.host.querySelector("input[type=file]") as unknown as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [new File([new Uint8Array(10)], "plan.pdf", { type: "application/pdf" })] });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await until(() => assert.ok(arrive));
  return { page, errors, arrive: () => act(async () => arrive(Response.json({ id: "f1" }))) };
}

test("leaving the page asks; staying, the file arrives in it", async () => {
  const { page, errors, arrive } = await uploading();
  assert.equal(await mayLeave("home"), false);
  assert.match(asked[0], /„plan\.pdf“ wird noch hochgeladen/);
  await arrive();
  await until(() => assert.match(page.host.querySelector(".ProseMirror")!.innerHTML, /plan\.pdf/));
  assert.equal(await mayLeave("home"), true);
  assert.equal(asked.length, 1);
  assert.deepEqual(errors, []);
  await page.end();
});

test("closed by itself meanwhile (locked): the message names the file", async () => {
  const { page, errors, arrive } = await uploading();
  await page.end();
  await arrive();
  await until(() => assert.match(String(currentToast()?.text), /„plan\.pdf“ wurde hochgeladen, aber nicht in die Seite eingefügt/));
  assert.deepEqual(errors, []);
});
