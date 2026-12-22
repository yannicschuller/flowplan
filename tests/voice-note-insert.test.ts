// A voice note in the page is its recording and below it the words
// (modules/screens/ui/editor.tsx insertVoice, #1481): the recording just inserted
// is still selected when the words are there at once (recognised on the
// device), and must not be replaced by them.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import type { JSONContent } from "@tiptap/core";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-voice-insert-"));
const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser", "KeyboardEvent"]) {
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
}
if (!("requestAnimationFrame" in g)) g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
after(async () => {
  await win.happyDOM.close();
});
const { documentExtensions } = await import("../modules/document-model/document-schema");
const { fileBlock } = await import("../modules/files/file-blocks");
const { insertBelow } = await import("../modules/editor-kit/insert-below");
const { transcriptHtml } = await import("../modules/transcription/transcript");
const { Editor } = await import("@tiptap/core");

const words = transcriptHtml({ segments: [{ start: 0, end: 1, text: "Milch und Brot kaufen." }] }, { title: "Transkript", speaker: String })!;
for (const [name, content] of [
  ["a transcript with times", words],
  ["plain paragraphs", [{ type: "paragraph", content: [{ type: "text", text: "Milch und Brot kaufen." }] }]],
] as [string, string | JSONContent[]][])
  for (const html of ["<p></p>", "<p>Davor</p><p></p><p>Danach</p>"])
    test(`${name} goes below the recording in ${html}`, () => {
      const element = win.document.createElement("div");
      win.document.body.appendChild(element);
      const editor = new Editor({ element: element as unknown as HTMLElement, extensions: documentExtensions, content: html });
      editor.commands.setTextSelection(html === "<p></p>" ? 1 : 8);
      editor.chain().insertContent(fileBlock({ url: "/api/files/1", name: "a.webm", type: "audio/webm" }) as JSONContent).run();
      insertBelow(editor, content);
      const kinds = editor.getJSON().content!.map((n) => n.type);
      const audio = kinds.indexOf("media");
      assert.ok(audio >= 0, `the recording stays: ${kinds}`);
      assert.match(JSON.stringify(editor.getJSON().content![audio + 1]), /Milch und Brot kaufen\./);
      editor.destroy();
    });
