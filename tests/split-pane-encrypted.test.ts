// Split view and center peek (#885): an end-to-end encrypted document is
// decrypted only in the main view, so the pane shows "Open in the main
// view" instead of the plaintext editor with the server's empty text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
const pane = source("components/split-pane.tsx");

test("the split pane does not mount the plaintext editor for an encrypted document", () => {
  const branch = pane.match(/else if \(([^\n]*)\)\n\s*body = \(\n\s*<DocumentEditor/);
  assert.ok(branch, "the document branch");
  assert.match(branch[1], /!data\.encrypted/);
  // Without the editor no block handles' room and no related pages.
  assert.match(pane, /const blockRoom = [^\n]*!data\.encrypted;/);
  assert.match(pane, /closed=\{!!data\.locked \|\| !!data\.encrypted\}/);
  // It falls through to the fallback that opens the main view.
  assert.match(pane, /<div className="split-unsupported">[\s\S]*?onOpenMain\(pageId\)/);
});

test("the center peek is the same pane", () => {
  assert.match(source("components/center-page.tsx"), /<SplitPane \{\.\.\.pane\} variant="center"/);
});
