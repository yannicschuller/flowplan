// A file dropped into the page editor (components/editor.tsx) holds its page
// until it has arrived (components/editor-work.ts).
import assert from "node:assert/strict";
import { test } from "node:test";

const { act, openEditor, server, until, win } = await import("./helpers/editor-page");
const g = globalThis as Record<string, unknown>;
g.history = win.history;
const { leavesUnsaved, mayLeave } = await import("../lib/leave-guard");

const choose = (host: Element) => {
  const input = host.querySelector("input[type=file]") as unknown as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: [new File([new Uint8Array(10)], "plan.pdf", { type: "application/pdf" })] });
  return act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
};

// The request of an upload, answered when the test says so.
type Sent = { aborted: boolean; answer: (body: object) => Promise<void> };
const sent: Sent[] = [];
g.XMLHttpRequest = class {
  upload = {};
  status = 200;
  responseText = "";
  onload = () => {};
  onabort = () => {};
  aborted = false;
  open() {}
  setRequestHeader() {}
  send() {
    sent.push(this);
  }
  answer = (body: object) =>
    act(async () => {
      this.responseText = JSON.stringify(body);
      this.onload();
    });
  abort() {
    this.aborted = true;
    this.onabort();
  }
};

test("leaving asks until the file is in the page; leaving anyway ends the upload", async () => {
  win.location.hash = "#page=p1";
  const questions: string[] = [];
  let answer = false;
  (win as unknown as { confirm: (text: string) => boolean }).confirm = (text) => (questions.push(text), answer);
  const editor = await openEditor({ html: "<p>Text</p>" });
  await choose(editor.host);
  await until(() => assert.equal(sent.length, 1));
  assert.equal(await mayLeave("page=p2"), false);
  assert.match(questions[0], /„plan\.pdf“ wird noch hochgeladen/);
  await sent[0].answer({ url: "/api/files/00000000-0000-4000-8000-000000000001" });
  await until(() => assert.match(editor.editor.getHTML(), /00000000-0000-4000-8000-000000000001/));
  assert.equal(leavesUnsaved("page=p2"), false);
  await choose(editor.host);
  await until(() => assert.equal(sent.length, 2));
  answer = true;
  await act(async () => assert.equal(await mayLeave("page=p2"), true));
  assert.equal(sent[1].aborted, true);
  assert.equal(editor.host.querySelector(".upload-placeholder"), null);
  assert.deepEqual(editor.errors, []);
  await editor.end();
});

test("a draft day somebody created meanwhile opens without a question about the file", async () => {
  win.location.hash = "#page=p1";
  let held: boolean | undefined;
  const editor = await openEditor({ html: "<p></p>", draft: { journal: true, ensure: async () => ((held = leavesUnsaved("page=p2")), false) } });
  await choose(editor.host);
  await until(() => assert.equal(held, false));
  assert.equal(server.asked.some((a) => a.path === "/api/upload"), false);
  await editor.end();
});
