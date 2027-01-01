// The bar "Du bist in einem Anruf auf einem anderen Gerät" (components/calls/
// other-device-call.tsx) after a reload while the tab joined: the place the
// server still holds is this tab's own, no other device's.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

registerHooks({
  resolve: (specifier, context, next) => (specifier === "next/error" ? { url: "stub:next-error", shortCircuit: true } : next(specifier, context)),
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
const { OtherDeviceCall } = await import("../components/calls/other-device-call");
const { keepPlace, placeOf, takePlace } = await import("../components/calls/call-place");

const context = { kind: "page", id: "p1" } as const;
const running = { call: "c1", context, key: "page:p1", title: "Planung", startedAt: 1 };
let asked = 0;
globalThis.fetch = (async () => {
  asked++;
  return { ok: true, status: 200, headers: new Headers(), json: async () => ({ calls: [running] }) } as Response;
}) as typeof fetch;

let close = async () => {};
afterEach(() => close());
async function bar() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  close = async () => {
    close = async () => {};
    await act(async () => root.unmount());
  };
  await act(async () => root.render(h(OtherDeviceCall, { workspaceId: "w", self: { id: "mara", name: "Mara" } })));
  return () => host.querySelector(".other-device-call-title")?.textContent ?? null;
}

test("reloaded while it joined: not called another device, until its own place is over", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1e12 });
  keepPlace(placeOf(context, "mara"), "tab");
  t.mock.timers.tick(2000);
  const shown = await bar();
  assert.deepEqual([asked, shown()], [1, null]);
  // Reading it does not use it up: joining again still takes that place over.
  assert.equal(takePlace(placeOf(context, "mara")), "tab");
  keepPlace(placeOf(context, "mara"), "tab");
  // Still in that call a minute later: that is another device.
  await act(async () => t.mock.timers.tick(60_000));
  assert.deepEqual([asked, shown()], [2, "Planung"]);
});

test("a call elsewhere and another account's place are shown at once", async () => {
  for (const place of [placeOf({ kind: "page", id: "p2" }, "mara"), placeOf(context, "ben")]) {
    keepPlace(place, "tab");
    assert.equal((await bar())(), "Planung");
    await close();
  }
});
