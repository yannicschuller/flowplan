// How a picture arrives in the viewer (components/expand-viewer-picture.ts):
// until the file is there its frame stands in its size with the small version
// in it, the next picture is fetched ahead, and one that does not come says so.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/", width: 1200, height: 800 });
Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true });
Object.assign(globalThis, {
  window: win,
  document: win.document,
  location: win.location,
  HTMLElement: win.HTMLElement,
  HTMLImageElement: win.HTMLImageElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  MouseEvent: win.MouseEvent,
  KeyboardEvent: win.KeyboardEvent,
  MutationObserver: win.MutationObserver,
  matchMedia: win.matchMedia.bind(win),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 5),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  IS_REACT_ACT_ENVIRONMENT: true,
});
// The stage has a size (nothing is laid out here).
Object.defineProperty(win.HTMLElement.prototype, "clientWidth", { get: () => 1000, configurable: true });
Object.defineProperty(win.HTMLElement.prototype, "clientHeight", { get: () => 600, configurable: true });
// What the browser has of a picture shown in the page is set by the test.
const sizes = new WeakMap<object, { width: number; height: number; complete: boolean }>();
const inPage = new Map<string, { width: number; height: number }>();
const sizeOf = (img: HTMLImageElement) => sizes.get(img) ?? (inPage.has(img.getAttribute("src") || "") ? { ...inPage.get(img.getAttribute("src")!)!, complete: true } : { width: 0, height: 0, complete: false });
Object.defineProperties(win.HTMLImageElement.prototype, {
  naturalWidth: { get() { return sizeOf(this).width; }, configurable: true },
  naturalHeight: { get() { return sizeOf(this).height; }, configurable: true },
  complete: { get() { return sizeOf(this).complete; }, configurable: true },
  decode: { value: () => Promise.resolve(), configurable: true },
});
// Pictures asked for beside the one in the viewer.
class Ahead {
  static asked: Ahead[] = [];
  onload: (() => void) | null = null;
  naturalWidth = 0;
  naturalHeight = 0;
  complete = false;
  #src = "";
  get src() { return this.#src; }
  set src(value: string) {
    this.#src = value;
    if (value) Ahead.asked.push(this);
  }
}
const placeholders = new Map<string, { w: number; h: number }>();
Object.assign(globalThis, {
  Image: Ahead,
  fetch: async (url: string) => {
    const ids = decodeURIComponent(new URL(url, "https://flowplan.test").searchParams.get("ids") || "").split(",");
    return Response.json({ placeholders: Object.fromEntries(ids.filter((id) => placeholders.has(id)).map((id) => [id, placeholders.get(id)])) });
  },
});

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { clearPlaceholders } = await import("../components/image-placeholder");
const { default: ExpandViewer } = await import("../components/expand-viewer");
const { imageItem } = await import("../lib/expand-viewer");

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const file = (n: number) => `/api/files/${id(n)}`;
const wait = (ms = 20) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const asked = () => Ahead.asked.map((image) => image.src);
const shown = () => document.querySelector<HTMLImageElement>(".expand-viewer-frame img")!;
const frame = () => document.querySelector<HTMLElement>(".expand-viewer-frame")!;
const standIn = () => document.querySelector<HTMLElement>(".expand-viewer-frame > span");
const arrive = (img: HTMLImageElement, width: number, height: number) => {
  sizes.set(img, { width, height, complete: true });
  return act(async () => void img.dispatchEvent(new Event("load")));
};
let unmount = async () => {};
const open = async (srcs: string[], index = 0) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const items = srcs.map((src, i) => imageItem({ src, alt: `bild-${i}.jpg` }));
  await act(async () => root.render(React.createElement(ExpandViewer, { items, index, onClose: () => {} })));
  unmount = () => act(async () => root.unmount());
};
beforeEach(() => {
  Ahead.asked = [];
  inPage.clear();
  placeholders.clear();
  clearPlaceholders();
});
afterEach(async () => {
  await unmount();
  document.body.replaceChildren();
});

test("the first click shows the viewer's frame at once, with the picture's name and a way out", async () => {
  const { ImageViewer } = await import("../components/image-viewer");
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  unmount = () => act(async () => root.unmount());
  let closed = 0;
  // Its code is not there yet.
  act(() => root.render(React.createElement(ImageViewer, { image: { src: file(1), alt: "bild.jpg" }, onClose: () => void closed++ })));
  const early = document.querySelector<HTMLElement>('.expand-viewer[role="dialog"][aria-busy="true"]');
  assert.equal(early?.getAttribute("aria-label"), "bild.jpg");
  assert.ok(early!.contains(document.activeElement), "the focus is in it");
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  act(() => early!.querySelector<HTMLButtonElement>(".image-viewer-close")!.click());
  assert.equal(closed, 2, "Escape and the button close it");
  for (let i = 0; i < 100 && document.querySelector(".expand-viewer[aria-busy]"); i++) await wait(10);
  const viewer = document.querySelector<HTMLElement>(".expand-viewer")!;
  assert.equal(viewer.hasAttribute("aria-busy"), false);
  assert.ok(viewer.hasAttribute("data-still"), "the viewer takes its place without opening a second time");
  assert.equal(shown().getAttribute("src"), file(1));
});

test("until the picture is there, its frame stands in its size with the small version in it", async () => {
  placeholders.set(id(1), { w: 4000, h: 3000 });
  await open([file(1)]);
  assert.ok(document.querySelector('.expand-viewer-stage [role="status"]'), "it says that it loads");
  assert.deepEqual(asked(), [`${file(1)}?small=480`]);
  await wait();
  assert.ok(frame().hasAttribute("data-placed"), "the frame has its place before the picture is there");
  assert.equal(frame().style.getPropertyValue("--expand-w"), "800px");
  const width = frame().style.getPropertyValue("--expand-w");
  const small = Ahead.asked[0];
  Object.assign(small, { naturalWidth: 640, naturalHeight: 480, complete: true });
  await act(async () => small.onload?.());
  assert.match(standIn()!.style.backgroundImage, /\?small=480/);
  assert.equal(frame().style.getPropertyValue("--expand-w"), width, "the small version does not change the size");
  assert.equal(shown().getAttribute("src"), file(1), "the picture itself is the file");
  await arrive(shown(), 4000, 3000);
  await wait();
  assert.equal(standIn(), null, "nothing behind the picture any more");
  assert.equal(document.querySelector('.expand-viewer-stage [role="status"]'), null);
  assert.equal(frame().style.getPropertyValue("--expand-w"), width);
});

test("the size comes from the first bytes of the file where the server has no placeholder", async () => {
  await open([`/api/share/tok/files/${id(2)}`]);
  await wait();
  assert.equal(frame().hasAttribute("data-placed"), false);
  sizes.set(shown(), { width: 2000, height: 1000, complete: false });
  await wait();
  assert.ok(frame().hasAttribute("data-placed"));
  assert.equal(frame().style.getPropertyValue("--expand-h"), "500px");
});

test("a picture the page shows already is there at once and asks for nothing else", async () => {
  inPage.set(file(3), { width: 1000, height: 500 });
  await open([file(3)]);
  assert.ok(frame().hasAttribute("data-placed"));
  assert.equal(document.querySelector('.expand-viewer-stage [role="status"]'), null);
  assert.deepEqual(asked(), []);
});

test("the next picture is fetched ahead, once the one shown is there", async () => {
  await open([file(1), file(2), file(3), "https://elsewhere.example/a.jpg"], 1);
  await wait();
  assert.deepEqual(asked(), [`${file(2)}?small=480`], "first the one shown");
  await arrive(shown(), 800, 600);
  await wait();
  assert.deepEqual(asked().slice(1).sort(), [`${file(1)}?small=480`, file(3), `${file(3)}?small=480`].sort());
  // Back through them: the one before is next now.
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
  assert.equal(shown().getAttribute("src"), file(1));
  await arrive(shown(), 800, 600);
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  await arrive(shown(), 800, 600);
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  await arrive(shown(), 800, 600);
  await wait();
  assert.ok(!asked().some((src) => src.startsWith("https://elsewhere")), "nothing is asked of other servers ahead");
  assert.ok(frame().hasAttribute("data-placed"), "pictures of the same size are placed each");
});

test("a device that saves data gets only the small version ahead", async () => {
  Object.defineProperty(win.navigator, "connection", { value: { saveData: true }, configurable: true });
  try {
    await open([file(1), file(2)]);
    await arrive(shown(), 800, 600);
    await wait();
    assert.deepEqual(asked(), [`${file(1)}?small=480`, `${file(2)}?small=480`]);
  } finally {
    Object.defineProperty(win.navigator, "connection", { value: undefined, configurable: true });
  }
});

test("a picture that does not come says so; “Try again” asks for it once more", async () => {
  await open([file(4)]);
  const before = shown();
  await act(async () => void before.dispatchEvent(new Event("error")));
  const alert = document.querySelector<HTMLElement>('.expand-viewer-stage [role="alert"]');
  assert.ok(alert, "no empty box in its place");
  assert.equal(frame().hasAttribute("data-placed"), false);
  await act(async () => void alert.querySelector("button")!.click());
  assert.equal(document.querySelector('.expand-viewer-stage [role="alert"]'), null);
  assert.notEqual(shown(), before, "a new request");
  await arrive(shown(), 1000, 500);
  await wait();
  assert.equal(frame().style.getPropertyValue("--expand-w"), "1000px");
});

test("when only the small version comes (offline), it stays, with the message over it", async () => {
  await open([file(5)]);
  const small = Ahead.asked[0];
  Object.assign(small, { naturalWidth: 640, naturalHeight: 480, complete: true });
  await act(async () => small.onload?.());
  await act(async () => void shown().dispatchEvent(new Event("error")));
  assert.ok(document.querySelector(".expand-viewer-failed[data-over] [role=alert]"));
  assert.ok(frame().hasAttribute("data-placed"));
  assert.match(standIn()!.style.backgroundImage, /\?small=480/);
  assert.equal(shown().hidden, true);
});

test("a file with a new version since the page was opened: the new one, not what the browser still has", async () => {
  const { fileContentChanged } = await import("../components/file-content");
  const fresh = (n: number) => new RegExp(`^${file(n)}\\?(small=480&)?v=\\w+$`);
  fileContentChanged(id(6));
  fileContentChanged(id(7));
  await open([file(6), file(7)]);
  await wait();
  assert.equal(asked().length, 1);
  assert.match(asked()[0], fresh(6));
  await arrive(shown(), 800, 600);
  await wait();
  assert.equal(asked().length, 3);
  for (const src of asked().slice(1)) assert.match(src, fresh(7));
});
