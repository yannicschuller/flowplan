// The bar "Du bist in einem Anruf auf einem anderen Gerät" (components/calls/
// other-device-call.tsx) after a reload while the tab joined: the place the
// server still holds is this tab's own, no other device's.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

registerHooks({
  resolve: (specifier, context, next) => {
    if (specifier === "next/error") return { url: "stub:next-error", shortCircuit: true };
    const found = next(specifier, context);
    // A page has one place: the bar's is the one of its own page (below).
    const page = specifier === "./call-place" && /\?page=\d+/.exec(context.parentURL ?? "");
    return page ? { ...found, url: found.url + page[0] } : found;
  },
  load: (url, context, next) => {
    const source = url === "stub:next-error" ? "export const catchError = (view) => view; export default null;" : /\.css(\?|$)/.test(url) ? "" : null;
    return source === null ? next(url, context) : { format: "module", shortCircuit: true, source };
  },
});
const win = new Window({ url: "https://flowplan.test/" });
const NAMES = ["localStorage", "sessionStorage", "HTMLElement", "SVGElement", "Element", "Node", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "MutationObserver"] as const;
Object.assign(win, { setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args), clearInterval: (id: NodeJS.Timeout) => clearInterval(id) });
Object.assign(globalThis, {
  window: win,
  document: win.document,
  location: win.location,
  ...Object.fromEntries(NAMES.map((name) => [name, win[name]])),
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { placeOf } = await import("../components/calls/call-place");

const context = { kind: "page", id: "p1" } as const;
const running = { call: "c1", context, key: "page:p1", title: "Planung", startedAt: 1 };
let asked = 0;
globalThis.fetch = (async () => {
  asked++;
  return { ok: true, status: 200, headers: new Headers(), json: async () => ({ calls: [running] }) } as Response;
}) as typeof fetch;

let close = async () => {};
afterEach(() => close());
// A page of this tab, as it starts: what the one before left in the tab's
// storage is still there.
let pages = 0;
async function opened() {
  const at = (file: string) => new URL(`../components/calls/${file}?page=${pages}`, import.meta.url).href;
  pages++;
  const { OtherDeviceCall } = (await import(at("other-device-call.tsx"))) as typeof import("../components/calls/other-device-call");
  const place = (await import(at("call-place.ts"))) as typeof import("../components/calls/call-place");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  close = async () => {
    close = async () => {};
    await act(async () => root.unmount());
  };
  await act(async () => root.render(h(OtherDeviceCall, { workspaceId: "w", self: { id: "mara", name: "Mara" } })));
  return { ...place, shown: () => host.querySelector(".other-device-call-title")?.textContent ?? null };
}
const left = (place: string) => sessionStorage.setItem("flowplan:call-place", JSON.stringify({ place, client: "tab", at: Date.now() }));
const askAgain = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));

test("reloaded while it joined: not called another device, until its own place is over", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1e12 });
  left(placeOf(context, "mara"));
  t.mock.timers.tick(2000);
  const first = await opened();
  assert.deepEqual([asked, first.shown()], [1, null]);
  // A tab duplicated now does not copy it, yet the next reload still has it.
  assert.equal(sessionStorage.length, 0);
  await close();
  window.dispatchEvent(new Event("pagehide"));
  const { shown } = await opened();
  await askAgain();
  assert.deepEqual([asked, shown()], [3, null]);
  // Still in that call a minute later: that is another device.
  await act(async () => t.mock.timers.tick(60_000));
  assert.deepEqual([asked, shown()], [4, "Planung"]);
});

test("a call elsewhere and another account's place are shown at once", async () => {
  for (const place of [placeOf({ kind: "page", id: "p2" }, "mara"), placeOf(context, "ben")]) {
    left(place);
    assert.equal((await opened()).shown(), "Planung");
    await close();
  }
});

test("a join without an answer, the page not reloaded: still shown, and tried again as the same tab", async () => {
  const { keepPlace, takePlace, shown } = await opened();
  keepPlace(placeOf(context, "mara"), "tab");
  await askAgain();
  assert.equal(shown(), "Planung");
  assert.equal(takePlace(placeOf(context, "mara")), "tab");
});
