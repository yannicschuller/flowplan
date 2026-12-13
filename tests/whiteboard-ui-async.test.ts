import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test } from "node:test";
import { Window } from "happy-dom";
import { PAGE_SAVED_EVENT } from "../modules/document-model/page-saved";
import { pictureData } from "../modules/whiteboards/ui/board-export";
import { CardExcerpt, useCardDocument } from "../modules/whiteboards/ui/card-preview";

const win = new Window({ url: "https://board.example.test/" });
class Picture {
  static latest: Picture;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 20;
  naturalHeight = 10;
  constructor() {
    Picture.latest = this;
  }
}
for (const [key, value] of Object.entries({
  window: win, document: win.document, location: win.location, Image: Picture, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");

test("export timeout detaches image handlers and ignores an already queued load", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const create = t.mock.method(document, "createElement");
  const result = pictureData("https://images.example.test/late");
  const image = Picture.latest;
  const late = image.onload;
  assert.ok(late);
  t.mock.timers.tick(6000);
  assert.equal(await result, null);
  late();
  assert.equal(create.mock.callCount(), 0);
  assert.equal(image.onload, null);
  assert.equal(image.onerror, null);
});

test("failed export image stays a placeholder when another event arrives", async () => {
  const result = pictureData("https://images.example.test/failed");
  const image = Picture.latest;
  image.onerror?.();
  assert.equal(await result, null);
  assert.equal(image.onload, null);
  assert.equal(image.onerror, null);
});

function Cards({ pageId }: { pageId: string }) {
  const doc = useCardDocument(pageId);
  return h("div", null, h(CardExcerpt, { pageId }), doc.state === "ready" ? doc.html : doc.state);
}

test("a save supersedes both pending card previews, including cache and subsequent page switches", async (t) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const requests: PromiseWithResolvers<Response>[] = [];
  t.mock.method(globalThis, "fetch", () => {
    const request = Promise.withResolvers<Response>();
    requests.push(request);
    return request.promise;
  });
  const render = (pageId: string) => act(async () => root.render(h(StrictMode, null, h(Cards, { pageId }))));
  const finish = (offset: number, value: string) => act(async () => {
    for (const request of requests.slice(offset, offset + 2))
      request.resolve(Response.json({ html: value + "-doc", excerpt: value + "-excerpt" }));
  });
  await render("first");
  assert.equal(requests.length, 2);
  await act(async () => {
    window.dispatchEvent(new window.CustomEvent(PAGE_SAVED_EVENT, { detail: "first" }));
  });
  assert.equal(requests.length, 4);
  await finish(2, "new");
  await finish(0, "old");
  assert.equal(host.textContent, "new-excerptnew-doc");
  await render("second");
  assert.equal(host.textContent, "loading");
  await render("first");
  await finish(4, "other");
  assert.equal(host.textContent, "new-excerptnew-doc");
  assert.equal(requests.length, 6);
});

test("stopping timer music invalidates a pending audio resume and a failed unlock", async (t) => {
  const { timerMusic } = await import("../modules/whiteboards/ui/timer-music");
  const resume = Promise.withResolvers<void>();
  class Audio {
    currentTime = 0;
    state = "suspended";
    createGain() {
      return { gain: { value: 0, setTargetAtTime: () => 0 }, connect: () => this };
    }
    resume() {
      return resume.promise;
    }
    suspend() {
      return Promise.resolve();
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: Audio });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "AudioContext", original);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  });
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const music = timerMusic();
  let updates = 0;
  const stop = music.subscribe(() => updates++);
  const pending = music.play("calm");
  music.unlock();
  music.stop();
  resume.reject(new Error("playback denied"));
  await pending;
  assert.equal(music.playing, null);
  assert.equal(music.blocked, false);
  assert.equal(updates, 1);
  stop();
  music.stop();
  assert.equal(updates, 1);
});

test("embedded board ignores an older success after access is denied and stops polling on close", async (t) => {
  const hooks = registerHooks({
    load(url, context, next) {
      return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
    },
  });
  t.after(() => hooks.deregister());
  const { useBoard } = await import("../modules/whiteboards/ui/embed");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const first = Promise.withResolvers<Response>();
  const second = Promise.withResolvers<Response>();
  let requests = 0;
  t.mock.method(globalThis, "fetch", () => ++requests === 1 ? first.promise : second.promise);
  t.mock.timers.enable({ apis: ["setInterval"] });
  function Embed() {
    const { board, error } = useBoard("first");
    return error ? "denied" : board?.title ?? "loading";
  }
  try {
    await act(async () => root.render(h(Embed)));
    await act(async () => t.mock.timers.tick(5000));
    assert.equal(requests, 2);
    await act(async () => second.resolve(Response.json({}, { status: 401 })));
    assert.equal(host.textContent, "denied");
    await act(async () => first.resolve(Response.json({ page: { kind: "whiteboard", title: "old" }, whiteboard: { state: "AAA=" } })));
    assert.equal(host.textContent, "denied");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
  t.mock.timers.tick(5000);
  assert.equal(requests, 2);
});
