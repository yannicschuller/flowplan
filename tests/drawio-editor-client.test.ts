import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Window } from "happy-dom";
import { drawioConfig, drawioImageUrl } from "../modules/document-model/drawio";
import { drawioEditor, drawioOpenQueued, queueDrawioOpen, setDrawioEditor, takeDrawioOpen } from "../modules/drawio/editor-session";
import { drawioNodeView, type DrawioTarget } from "../modules/drawio/ui/drawio-editor";

const win = new Window({ url: "https://flowplan.test/" });
after(() => win.happyDOM.close());
for (const key of ["window", "document", "location"] as const) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {
    value: key === "window" ? win : win[key],
    writable: true,
    configurable: true,
    enumerable: true,
  });
  after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}

test("a page queued from a template opens once and uses the bundled editor on this origin", () => {
  setDrawioEditor(drawioConfig("", "32.6.9"));
  assert.equal(drawioEditor()?.url, "https://flowplan.test/drawio/32.6.9/");
  queueDrawioOpen("template-page");
  assert.equal(drawioOpenQueued("other-page"), false);
  assert.ok(takeDrawioOpen("template-page"));
  assert.equal(drawioOpenQueued("template-page"), false);
  setDrawioEditor(null);
  assert.equal(drawioEditor(), null);
});

test("the editor block opens the current diagram and keeps its stored picture in reading mode", () => {
  setDrawioEditor(drawioConfig("https://editor.example.org/"));
  const svg = "<svg></svg>";
  const opened: DrawioTarget[] = [];
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: [StarterKit, drawioNodeView((target) => opened.push(target))],
    content: { type: "doc", content: [{ type: "drawioBlock", attrs: { xml: "<diagram/>", svg } }] },
  });
  try {
    const block = editor.view.dom.querySelector<HTMLElement>(".drawio-block")!;
    assert.equal(block.querySelector("img")?.src, drawioImageUrl(svg));
    block.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter" }));
    assert.equal(opened[0]?.xml, "<diagram/>");
    assert.equal(opened[0]?.getPos?.(), 0);
    const edit = block.querySelectorAll("button")[1]!;
    let bubbled = 0;
    block.addEventListener("keydown", () => bubbled++);
    block.addEventListener("click", () => bubbled++);
    edit.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const click = new window.MouseEvent("click", { bubbles: true, cancelable: true });
    edit.dispatchEvent(click);
    assert.equal(click.defaultPrevented, true);
    assert.equal(bubbled, 0);
    assert.equal(opened.length, 2);
    editor.setEditable(false);
    assert.equal(block.getAttribute("role"), "figure");
    assert.equal(block.querySelector("img")?.src, drawioImageUrl(svg));
    assert.equal(block.querySelectorAll("button").length, 1);
    assert.equal(block.querySelector("iframe"), null);
  } finally {
    editor.destroy();
    setDrawioEditor(null);
  }
});
