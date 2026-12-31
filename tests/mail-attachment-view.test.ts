import assert from "node:assert/strict";
import test from "node:test";
import { attachmentView } from "../lib/mail-app/attachment-view";

test("pictures and PDFs open in the viewers, with a type from the list", () => {
  assert.deepEqual(attachmentView({ mimeType: "image/png", filename: "a.png" }), { kind: "image", mime: "image/png" });
  assert.deepEqual(attachmentView({ mimeType: "IMAGE/JPG; name=x", filename: null }), { kind: "image", mime: "image/jpeg" });
  assert.deepEqual(attachmentView({ mimeType: "application/pdf", filename: "plan" }), { kind: "pdf", mime: "application/pdf" });
  // No type of its own: by the name.
  assert.deepEqual(attachmentView({ mimeType: "application/octet-stream", filename: "Rechnung.PDF" }), { kind: "pdf", mime: "application/pdf" });
  assert.deepEqual(attachmentView({ mimeType: "", filename: "foto.jpeg" }), { kind: "image", mime: "image/jpeg" });
});

test("nothing that could run is opened, whatever its name says", () => {
  for (const file of [
    { mimeType: "text/html", filename: "seite.html" },
    { mimeType: "text/html", filename: "bild.png" },
    { mimeType: "image/svg+xml", filename: "logo.svg" },
    { mimeType: "image/svg+xml", filename: "logo.png" },
    { mimeType: "application/octet-stream", filename: "logo.svg" },
    { mimeType: "application/octet-stream", filename: "seite.htm" },
    { mimeType: "application/xhtml+xml", filename: "a.pdf" },
    { mimeType: "image/constructor", filename: "a" },
    { mimeType: "", filename: "a.constructor" },
    { mimeType: "text/calendar", filename: "invite.ics" },
    { mimeType: "application/zip", filename: "a.zip" },
    { mimeType: null, filename: null },
  ])
    assert.equal(attachmentView(file), null, JSON.stringify(file));
});
