// The hosts of the file viewers (modules/viewers/ui/viewer-host.tsx): which
// click on a link opens a viewer, and what a preview route's answer means.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window, type Element as DomElement } from "happy-dom";
import { clickedFile } from "../modules/viewers/ui/viewer-host";
import { HTML, MODEL } from "../modules/viewers/ui/viewer-kinds";
import { previewProblem } from "../modules/ui/ui/viewer-parts";

const page = (html: string) => {
  const window = new Window();
  window.document.body.innerHTML = html;
  return window.document;
};
const click = (target: DomElement | null, extra: Partial<{ button: number; defaultPrevented: boolean; metaKey: boolean; ctrlKey: boolean }> = {}) => ({
  button: 0,
  defaultPrevented: false,
  metaKey: false,
  ctrlKey: false,
  target: target && Object.assign(new EventTarget(), { closest: target.closest.bind(target) }),
  ...extra,
});

test("a link to a file the viewer shows opens it, named by the link, its block or its text", () => {
  const doc = page(`
    <a id="text" href="/api/files/abc">part.stl</a>
    <a id="data" href="/api/files/abc" data-model="gear.step">Gear</a>
    <div class="model-block" data-title="box.obj"><a id="block" href="/api/share/t1/files/abc"><span id="inner">Open</span></a></div>
    <a id="other" href="/api/files/abc">notes.txt</a>
    <a id="away" href="https://example.com/part.stl">part.stl</a>`);
  assert.deepEqual(clickedFile(click(doc.getElementById("text")), MODEL), { src: "/api/files/abc", title: "part.stl" });
  assert.deepEqual(clickedFile(click(doc.getElementById("data")), MODEL), { src: "/api/files/abc", title: "gear.step" });
  assert.deepEqual(clickedFile(click(doc.getElementById("inner")), MODEL), { src: "/api/share/t1/files/abc", title: "box.obj" });
  assert.equal(clickedFile(click(doc.getElementById("other")), MODEL), null);
  assert.equal(clickedFile(click(doc.getElementById("away")), MODEL), null);
});

test("other buttons, handled clicks and links marked as downloads go on, for every viewer", () => {
  const doc = page(`<a id="file" href="/api/files/abc">page.html</a><a id="model" href="/api/files/abc" download="part.stl">part.stl</a><a id="html" href="/api/files/abc" download="page.html">page.html</a>`);
  assert.equal(clickedFile(click(doc.getElementById("file"), { button: 1 }), HTML), null);
  assert.equal(clickedFile(click(doc.getElementById("file"), { defaultPrevented: true }), HTML), null);
  assert.equal(clickedFile(click(doc.getElementById("html")), HTML), null);
  // Behaviour change of the untangle: the 3D viewer, too, leaves a download link alone.
  assert.equal(clickedFile(click(doc.getElementById("model")), MODEL), null);
});

test("in text being edited only with ⌘ or Ctrl", () => {
  const doc = page(`<div contenteditable="true"><a id="link" href="/api/files/abc">page.html</a></div>`);
  const link = doc.getElementById("link");
  assert.equal(clickedFile(click(link), HTML), null);
  assert.deepEqual(clickedFile(click(link, { metaKey: true }), HTML), { src: "/api/files/abc", title: "page.html" });
  assert.deepEqual(clickedFile(click(link, { ctrlKey: true }), HTML), { src: "/api/files/abc", title: "page.html" });
});

test("a preview route's status: too large, unreadable, gone or refused, anything else failed", () => {
  assert.equal(previewProblem(413), "large");
  assert.equal(previewProblem(422), "unreadable");
  for (const status of [403, 404, 410, 415]) assert.equal(previewProblem(status), "missing");
  for (const status of [400, 500, 502]) assert.equal(previewProblem(status), "failed");
});
