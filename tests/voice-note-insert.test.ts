// A voice note in the page is its recording and below it the words
// (lib/voice-text.ts, #1481): they go below the recording wherever the
// caret is by then, and a placeholder keeps the place meanwhile.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { JSONContent } from "@tiptap/core";
import * as doc from "./helpers/document-editor";

after(() => doc.closeWindow());
const { fileBlock } = await import("../lib/file-blocks");
const { voiceTextBelow } = await import("../lib/voice-text");
const { UploadPlaceholders } = await import("../lib/upload-placeholders");
const { Editor } = await import("@tiptap/core");
const { documentExtensions } = await import("../lib/document-schema");
type Transcript = import("../lib/transcribe").Transcript;

const URL = "/api/files/1";
const file = new File([new Uint8Array(3_000_000)], "a.webm", { type: "audio/webm" });
const t = (de: string, en: string) => (void de, en);
const timed: Transcript = { text: "Milk and bread.", segments: [{ start: 0, end: 1, text: "Milk and bread." }], speakers: false };
const plain: Transcript = { text: "Milk and bread.", segments: [], speakers: false };
// A page with the caret where the recording goes, and the recording put in.
function withRecording(html: string, at: number) {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({ element, extensions: [...documentExtensions, UploadPlaceholders], content: html });
  editor.commands.setTextSelection(at);
  editor.chain().insertContent(fileBlock({ url: URL, name: "a.webm", type: "audio/webm" }) as JSONContent).run();
  return editor;
}
const kinds = (editor: InstanceType<typeof Editor>) => editor.getJSON().content!.map((n) => n.type);
const held = { begun: 0, over: 0 };
const begin = () => {
  held.begun++;
  return () => void held.over++;
};
const never = () => assert.fail("not asked for");

for (const [name, ready] of [["a transcript with times", timed], ["plain paragraphs", plain]] as const)
  for (const html of ["<p></p>", "<p>Before</p><p></p><p>After</p>"])
    test(`${name} recognised on the device go below the recording in ${html}`, async () => {
      const editor = withRecording(html, html === "<p></p>" ? 1 : 9);
      const said = await voiceTextBelow(editor, { file, url: URL, t, ready, begin: never, transcribe: never, lost: never });
      assert.ok(said && said !== "empty");
      const audio = kinds(editor).indexOf("media");
      assert.ok(audio >= 0, `the recording stays: ${kinds(editor)}`);
      assert.match(JSON.stringify(editor.getJSON().content![audio + 1]), /Milk and bread\./);
      assert.equal(editor.state.doc.resolve(said.at).parent.textContent.endsWith("Milk and bread."), true);
      editor.destroy();
    });

test("words that take a while: a placeholder below the recording, and writing goes on undisturbed", async () => {
  const editor = withRecording("<p>Before</p><p></p><p>After</p>", 9);
  let arrive!: (data: Transcript) => void;
  let report!: (share: number) => void;
  const waiting = voiceTextBelow(editor, {
    file,
    url: URL,
    t,
    ready: null,
    begin,
    transcribe: ({ onProgress }) => ((report = onProgress), new Promise((resolve) => (arrive = resolve))),
    lost: never,
  });
  const box = () => editor.view.dom.querySelector<HTMLElement>(".upload-placeholder")!;
  const placeOf = (type: string) => doc.positionOf(editor.state.doc, type);
  const bar = () => box().querySelector('[role="progressbar"]')!;
  assert.ok(box().compareDocumentPosition(editor.view.nodeDOM(placeOf("media"))!) & Node.DOCUMENT_POSITION_PRECEDING, "below the recording");
  assert.ok(box().compareDocumentPosition(editor.view.nodeDOM(editor.state.doc.content.size - editor.state.doc.lastChild!.nodeSize)!) & Node.DOCUMENT_POSITION_FOLLOWING, "above what follows");
  assert.match(box().textContent!, /^Turning the voice note into text …$/);
  // Nobody can say how far it is; while a long recording goes up, one can.
  assert.equal(bar().hasAttribute("aria-valuenow"), false);
  assert.equal(bar().getAttribute("aria-label"), "Turning the voice note into text …");
  report(0.5);
  assert.equal(bar().getAttribute("aria-valuenow"), "50");
  report(1);
  assert.equal(bar().hasAttribute("aria-valuenow"), false);
  // The person writes on below.
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  doc.typeText(editor, " that");
  arrive(timed);
  assert.ok(await waiting);
  assert.equal(box(), null);
  const at = kinds(editor).indexOf("media");
  assert.match(JSON.stringify(editor.getJSON().content![at + 1]), /Milk and bread\./);
  doc.typeText(editor, " day");
  assert.equal(editor.state.doc.lastChild!.textContent, "After that day", "the caret stayed");
  assert.deepEqual(held, { begun: 1, over: 1 });
  editor.destroy();
});

test("cancelled: nothing comes and the request ends; gone meanwhile: the words are not lost", async () => {
  const editor = withRecording("<p></p>", 1);
  let stopped = false;
  const cancelled = voiceTextBelow(editor, {
    file,
    url: URL,
    t,
    ready: null,
    begin,
    transcribe: ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => ((stopped = true), reject(signal.reason)))),
    lost: never,
  });
  const button = editor.view.dom.querySelector<HTMLButtonElement>(".upload-placeholder button")!;
  assert.equal(button.getAttribute("aria-label"), "Cancel turning the voice note into text");
  button.click();
  assert.equal(await cancelled, null);
  assert.equal(stopped, true);
  assert.equal(editor.view.dom.querySelector(".upload-placeholder"), null);
  assert.equal(JSON.stringify(editor.getJSON()).includes("Milk"), false);

  let arrive!: (data: Transcript) => void;
  const lost: string[] = [];
  const late = voiceTextBelow(editor, { file, url: URL, t, ready: null, begin, transcribe: () => new Promise((resolve) => (arrive = resolve)), lost: (text) => lost.push(text) });
  editor.destroy();
  arrive(plain);
  assert.equal(await late, null);
  assert.deepEqual(lost, ["Milk and bread."]);
});

test("on a touch screen the small button that cancels is 44 px to hit", () => {
  const css = readFileSync("app/mobile-ux.css", "utf8");
  const lists = [...css.matchAll(/:where\(([^{}]*)\)(::after)? \{([^}]*)\}/g)].filter(([, list]) => list.split(",").some((one) => one.trim() === ".upload-placeholder-cancel"));
  assert.match(lists.find(([, , after]) => after)![3], /inset: min\(0px, calc\(\(100% - 44px\) \/ 2\)\);/);
  assert.match(lists.find(([, , after]) => !after)![3], /position: relative;/);
});

test("a try that fails says why and offers another, with the same recording; closed, nothing comes", async () => {
  const editor = withRecording("<p>Before</p><p></p><p>After</p>", 9);
  const before = { ...held };
  const box = () => editor.view.dom.querySelector<HTMLElement>(".upload-placeholder");
  const button = (name: string) => [...box()!.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || b.textContent) === name);
  const until = async (ready: () => unknown) => {
    for (let i = 0; i < 100 && !ready(); i++) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.ok(ready());
  };
  let tries = 0;
  const waiting = voiceTextBelow(editor, {
    file,
    url: URL,
    t,
    ready: null,
    begin,
    transcribe: async () => {
      if (++tries < 3) throw new Error("The service does not answer.");
      return timed;
    },
    lost: never,
  });
  for (const attempt of [1, 2]) {
    await until(() => tries === attempt && button("Try again"));
    assert.match(box()!.textContent!, /The voice note was not turned into text\.The service does not answer\.Try again/);
    assert.equal(box()!.querySelector('[role="progressbar"]'), null);
    // Nothing is on its way: the page can be left.
    assert.equal(held.begun - before.begun, attempt);
    assert.equal(held.over - before.over, attempt);
    // The text goes on below meanwhile.
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    doc.typeText(editor, "!");
    button("Try again")!.click();
  }
  assert.ok(await waiting);
  assert.equal(box(), null);
  const at = kinds(editor).indexOf("media");
  assert.match(JSON.stringify(editor.getJSON().content![at + 1]), /Milk and bread\./);
  assert.equal(editor.state.doc.lastChild!.textContent, "After!!");

  const closed = voiceTextBelow(editor, { file, url: URL, t, ready: null, begin, transcribe: () => Promise.reject(new Error("No.")), lost: never });
  await until(() => box() && button("Close notice"));
  button("Close notice")!.click();
  assert.equal(await closed, null);
  assert.equal(box(), null);
  editor.destroy();
});

test("nowhere to say that it failed: the caller does", async () => {
  await assert.rejects(voiceTextBelow(null, { file, url: URL, t, ready: null, begin, transcribe: () => Promise.reject(new Error("No.")), lost: never }), /No\./);
});
