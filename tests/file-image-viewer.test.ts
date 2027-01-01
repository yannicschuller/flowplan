// Images of a Files property (#928, components/file-image-viewer.tsx): a
// plain click on the link to an uploaded image opens the in-app viewer
// instead of a tab (in the desktop app the bare image replaced the window).
// Inside a modal record the viewer is rendered in that dialog, so it takes
// clicks and Escape closes it, not the record; a click beside the image
// closes it too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/#page=p1&row=r1" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  MouseEvent: win.MouseEvent,
  KeyboardEvent: win.KeyboardEvent,
  matchMedia: win.matchMedia.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { FileImageHost, fileImageAt, fileImageProps, isViewableImage } = await import("../components/file-image-viewer");

const FILE = "/api/files/0b7c2a8e-4c1d-4e5f-9a6b-1c2d3e4f5a6b";
const link = (href: string, text: string, attrs: Record<string, string> = {}) => {
  const a = document.createElement("a");
  a.setAttribute("href", href);
  a.setAttribute("target", "_blank");
  for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
  a.textContent = text;
  document.body.append(a);
  return a;
};
const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };

test("which clicks open the viewer", () => {
  assert.equal(isViewableImage("image/png"), true);
  assert.equal(isViewableImage("image/heic"), false, "served as a download, the viewer could not show it");
  assert.equal(isViewableImage(undefined), false);
  assert.deepEqual(fileImageProps("image/jpeg"), { "data-file-image": "" });
  assert.deepEqual(fileImageProps("application/pdf"), {});
  const marked = link(FILE, "Scan", { "data-file-image": "" });
  assert.equal(fileImageAt({ ...plain, target: marked })?.src, FILE);
  // By name (shared records, server-rendered), through a share too.
  assert.equal(fileImageAt({ ...plain, target: link(FILE, "foto.JPG") })?.alt, "foto.JPG");
  assert.ok(fileImageAt({ ...plain, target: link("/api/share/tok/files/abc-1", "foto.webp") }));
  // Not: a PDF (its own viewer), another file, an external image, a
  // download link, text being edited, or a click that asks for a tab.
  assert.ok(fileImageAt({ ...plain, target: link(FILE, "angebot.pdf") }) === null);
  assert.ok(fileImageAt({ ...plain, target: link(FILE, "notizen.txt") }) === null);
  assert.ok(fileImageAt({ ...plain, target: link("https://example.com/foto.png", "foto.png", { "data-file-image": "" }) }) === null);
  assert.ok(fileImageAt({ ...plain, target: link(FILE, "foto.png", { download: "foto.png" }) }) === null);
  const editable = document.createElement("div");
  editable.setAttribute("contenteditable", "true");
  editable.append(link(FILE, "foto.png"));
  document.body.append(editable);
  assert.ok(fileImageAt({ ...plain, target: editable.firstChild as Element }) === null);
  for (const extra of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }, { defaultPrevented: true }])
    assert.ok(fileImageAt({ ...plain, ...extra, target: marked }) === null, JSON.stringify(extra));
  document.body.replaceChildren();
});

test("in a modal record: the viewer opens in it, Escape and a click beside it close only the viewer", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(FileImageHost)));
  // The record, as components/ui.tsx renders it, with a key handler like
  // Radix's (on the document, before the viewer's) that keeps the dialog
  // for a layer inside it (components/layer-host.ts).
  const record = document.createElement("div");
  record.setAttribute("role", "dialog");
  record.setAttribute("aria-modal", "true");
  document.body.append(record);
  let recordClosed = false;
  const recordKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if ((event.target as Element).closest?.("[data-layer]") && record.contains(event.target as Node)) return event.preventDefault();
    recordClosed = true;
  };
  document.addEventListener("keydown", recordKey, true);
  const a = link(FILE, "foto.png", { "data-file-image": "" });
  record.append(a);
  const href = win.location.href;
  const click = (target: Element) => {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    target.dispatchEvent(event);
    return event;
  };
  const viewer = () => document.querySelector<HTMLElement>(".image-viewer");

  // A click on a link focuses it (a dispatched event does not).
  a.focus();
  let event!: MouseEvent;
  await act(async () => void (event = click(a)));
  assert.equal(event.defaultPrevented, true, "no tab, no navigation");
  assert.ok(viewer(), "the viewer is open");
  assert.ok(viewer()!.parentElement === record, "rendered in the record (clickable under its modal layer)");
  assert.equal(viewer()!.querySelector("img")!.getAttribute("src"), FILE);
  assert.ok(document.activeElement === viewer()!.querySelector(".image-viewer-close"), "the close button has the focus");
  await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  assert.ok(viewer() === null, "Escape closes the viewer");
  assert.equal(recordClosed, false, "and not the record");
  assert.ok(document.activeElement === a, "the focus is back on the link");

  // A click beside the image closes it; a click on the image does not.
  await act(async () => void click(a));
  await act(async () => void click(viewer()!.querySelector("img")!));
  assert.ok(viewer(), "a click on the image keeps it");
  await act(async () => void click(viewer()!));
  assert.ok(viewer() === null, "a click beside it closes it");

  // The close button.
  await act(async () => void click(a));
  await act(async () => void click(viewer()!.querySelector(".image-viewer-close")!));
  assert.ok(viewer() === null, "the close button closes it");
  assert.equal(win.location.href, href, "Flowplan stayed where it was");

  // Outside a modal: in <body>.
  const loose = link(FILE, "bild.gif");
  await act(async () => void click(loose));
  assert.ok(viewer()!.parentElement === document.body, "in <body>");
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  assert.ok(viewer() === null, "closed");

  document.removeEventListener("keydown", recordKey, true);
  await act(async () => root.unmount());
  document.body.replaceChildren();
});
