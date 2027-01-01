// The app's PDF viewer takes only files of this instance. A PDF decrypted in
// the browser (an encrypted folder, a mail) has a blob: address, which it
// ignores: those open through components/local-file-viewer.tsx. The encrypted
// folder handed its PDFs to this viewer, so a click on one did nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  location: win.location,
  localStorage: win.localStorage,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  // Nothing is really loaded here.
  fetch: () => new Promise(() => {}),
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { openPdf, openPdfPanel, PdfViewerHost } = await import("../components/pdf-viewer");

test("the viewer opens files of this instance and no other address", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(PdfViewerHost)));
  const dialog = () => document.querySelector('[role="dialog"]');
  for (const src of ["blob:https://flowplan.test/6f1c0d5e-0000-4000-8000-000000000000", "blob:https://evil.test/x", "https://evil.test/a.pdf", "//evil.test/a.pdf", "data:application/pdf;base64,JVBERi0=", "javascript:alert(1)", "/api/files/../command", ""])
    for (const open of [openPdf, openPdfPanel]) {
      await act(async () => open(src, "a.pdf"));
      assert.equal(dialog(), null, `${open.name} ${src}`);
    }
  await act(async () => openPdf("/api/files/6f1c0d5e-0000-4000-8000-000000000000", "a.pdf"));
  assert.ok(dialog(), "a file of the instance opens");
  await act(async () => root.unmount());
});

test("what only the browser can read never goes to that viewer", () => {
  for (const file of ["components/encrypted-folder.tsx", "components/encrypted-folder-dialogs.tsx", "components/mail/mail-reader.tsx"])
    assert.doesNotMatch(readFileSync(file, "utf8"), /\bopenPdf(Panel)?\(/, file);
});
