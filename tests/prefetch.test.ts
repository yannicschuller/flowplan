// What is loaded ahead (components/prefetch.ts): the pointer resting on a
// page and the keyboard focus load its data, a finger only warms the code
// of its view – the tap that follows asks for the data itself.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { configurePrefetch, installPrefetch, INTENT_DELAY } from "../components/prefetch";
import { appCache } from "../lib/swr-cache";

// A row of the page tree, as the listener looks at it.
const row = (id: string) => {
  const el = { dataset: { prefetchPage: id }, contains: () => false, closest: (selector: string) => (selector.includes("[data-prefetch-page]") ? el : null) };
  return el;
};
type Listener = (e: unknown) => void;
function fakeRoot() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener: (type: string, fn: Listener) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: Listener) => void listeners.get(type)?.delete(fn),
    fire: (type: string, event: Record<string, unknown>) => listeners.get(type)?.forEach((fn) => fn(event)),
    count: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
  };
}
const realFetch = globalThis.fetch;
let asked: string[] = [],
  warmed: string[] = [];
let root: ReturnType<typeof fakeRoot>, stop: () => void;
beforeEach(() => {
  asked = [];
  warmed = [];
  appCache().scope("u1");
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify({ page: { id: "p", kind: "document" }, html: "" }), { status: 200 });
  }) as typeof fetch;
  configurePrefetch({ policy: () => "memory", page: () => ({ version: "1", kind: "document" }), preload: (kind) => void warmed.push(kind) });
  root = fakeRoot();
  stop = installPrefetch(root as unknown as Document);
});
afterEach(() => {
  stop();
  configurePrefetch(null);
  appCache().clear();
  globalThis.fetch = realFetch;
});
const later = () => new Promise((done) => setTimeout(done, INTENT_DELAY + 40));

test("a mouse resting on a page loads it", async () => {
  root.fire("pointerover", { pointerType: "mouse", target: row("hovered") });
  await later();
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^\/api\/pages\/hovered\?/);
});

test("a finger warms the view's code and loads no data, nor does the focus its tap gives", async () => {
  const target = row("tapped");
  root.fire("pointerdown", { pointerType: "touch", target });
  root.fire("touchstart", { target });
  root.fire("focusin", { target });
  await later();
  assert.deepEqual(warmed, ["document"]);
  assert.deepEqual(asked, []);
});

test("the focus of the Tab key loads the page", async () => {
  root.fire("focusin", { target: row("focused") });
  await later();
  assert.equal(asked.length, 1);
});

test("removing takes every listener off", () => {
  assert.ok(root.count() > 0);
  stop();
  assert.equal(root.count(), 0);
});

test("a page with a copy already is asked for what changed, and the copy is whole again", async () => {
  const kept = { page: { id: "seen", kind: "document" }, html: "<p>long</p>", state: "s", textTag: "t1", readers: [] };
  appCache().set("page:seen", kept, { version: "0", policy: "memory" });
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify({ page: { id: "seen", kind: "document" }, textTag: "t1", readers: ["ada"] }), { status: 200 });
  }) as typeof fetch;
  root.fire("pointerover", { pointerType: "mouse", target: row("seen") });
  await later();
  assert.match(asked[0], /textSince=t1/);
  assert.deepEqual(appCache().get("page:seen")?.value, { ...kept, readers: ["ada"] });
});
