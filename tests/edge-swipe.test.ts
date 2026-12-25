// The swipe from the left edge on touch screens (#285): who owns the edge
// (modules/app-shell/edge-swipe.ts), the person's choice in the iOS app and what the page
// tells the app (modules/app-shell/edge-swipe-pref.ts), and the width of the sidebar over
// the page, kept apart from the docked width.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const storageWindow = new Window({ url: "https://flowplan.test/" });
const store = storageWindow.localStorage;
after(() => storageWindow.happyDOM.close());
const fakeWindow: EventTarget & { FlowplanApp?: unknown } = new EventTarget();
for (const [key, value] of Object.entries({ localStorage: store })) Object.assign(globalThis, { [key]: value });
Object.assign(globalThis, { window: fakeWindow });
const {
  BACK_EDGE,
  OVERLAY_MAX,
  OVERLAY_MIN,
  OVERLAY_WIDTH_KEY,
  backOwnsEdge,
  clampOverlay,
  drawerSwipeApplies,
  openFrom,
  parseEdgeSwipePref,
  readOverlayWidth,
  writeOverlayWidth,
} = await import("../modules/app-shell/edge-swipe");
const { edgeSwipeChoosable, edgeSwipePref, onEdgeSwipePref, reportEdgeSwipe, setEdgeSwipePref } = await import("../modules/app-shell/edge-swipe-pref");
const { SIDEBAR_WIDTH_KEY } = await import("../modules/app-shell/layout-cookie");
const KEY = "flowplan.edge-swipe";

type Env = Parameters<typeof backOwnsEdge>[0];
const env = (extra: Partial<Env> = {}): Env => ({
  ios: true,
  inApp: true,
  appTakesChoice: true,
  pref: "drawer",
  canGoBack: true,
  standalone: false,
  ...extra,
});

test("the app that takes the choice: 'Seitenleiste öffnen' gives the very edge to the sidebar", () => {
  assert.equal(backOwnsEdge(env()), false);
  assert.equal(openFrom(env()), 0);
  // Also on the start page.
  assert.equal(openFrom(env({ canGoBack: false })), 0);
});

test("'Zurück' in the app: the edge is back while there is a step back, as before", () => {
  assert.equal(openFrom(env({ pref: "back" })), BACK_EDGE);
  assert.equal(openFrom(env({ pref: "back", canGoBack: false })), 0);
});

test("an app from before the choice keeps its back swipe, whatever the page has stored", () => {
  assert.equal(openFrom(env({ appTakesChoice: false })), BACK_EDGE);
  assert.equal(openFrom(env({ appTakesChoice: false, canGoBack: false })), 0);
});

test("Safari keeps its own back swipe; the installed web app and Android open at the edge", () => {
  assert.equal(openFrom(env({ inApp: false, appTakesChoice: false })), BACK_EDGE);
  assert.equal(openFrom(env({ inApp: false, appTakesChoice: false, pref: "drawer" })), BACK_EDGE);
  assert.equal(openFrom(env({ inApp: false, appTakesChoice: false, standalone: true })), 0);
  assert.equal(openFrom(env({ ios: false, pref: "back" })), 0);
  assert.equal(openFrom(env({ ios: false, inApp: false })), 0);
});

test("the swipe applies on phones and where the sidebar is collapsed, not over a docked one", () => {
  assert.equal(drawerSwipeApplies({ phone: true, collapsed: false }), true);
  assert.equal(drawerSwipeApplies({ phone: false, collapsed: true }), true);
  assert.equal(drawerSwipeApplies({ phone: false, collapsed: false }), false);
});

test("the choice: 'back' by default, both are kept once chosen; unknown values are the default", () => {
  assert.equal(parseEdgeSwipePref("back"), "back");
  assert.equal(parseEdgeSwipePref("drawer"), "drawer");
  assert.equal(parseEdgeSwipePref(null), "back");
  assert.equal(parseEdgeSwipePref("left"), "back");
  assert.equal(edgeSwipePref(), "back");
  let calls = 0;
  const stop = onEdgeSwipePref(() => calls++);
  setEdgeSwipePref("back");
  assert.equal(edgeSwipePref(), "back");
  assert.equal(store.getItem(KEY), "back");
  setEdgeSwipePref("drawer");
  assert.equal(edgeSwipePref(), "drawer");
  assert.equal(store.getItem(KEY), "drawer");
  assert.equal(calls, 2);
  // Another tab.
  store.setItem(KEY, "back");
  fakeWindow.dispatchEvent(Object.assign(new Event("storage"), { key: KEY }));
  assert.equal(calls, 3);
  assert.equal(edgeSwipePref(), "back");
  stop();
  setEdgeSwipePref("drawer");
});

test("the choice is offered and reported only to an app (iOS, Android) that takes it", () => {
  assert.equal(edgeSwipeChoosable(), false);
  const sent: unknown[] = [];
  // Android from 1.0.14: the app keeps a strip of the left edge from the system's back gesture.
  fakeWindow.FlowplanApp = { platform: "android", version: "1.1.0", edgeSwipe: (mode: "drawer" | "back", options?: { android?: boolean }) => sent.push([mode, options]) };
  assert.equal(edgeSwipeChoosable(), true);
  reportEdgeSwipe();
  // { android: true }: the app only acts on a report that says this
  // instance offers the choice on Android (an older one reports without it).
  assert.deepEqual(sent.splice(0), [["drawer", { android: true }]]);
  // An older Android app: not offered.
  fakeWindow.FlowplanApp = { platform: "android", version: "1.0.13" };
  assert.equal(edgeSwipeChoosable(), false);
  fakeWindow.FlowplanApp = { platform: "desktop", version: "1.1.0", edgeSwipe: (mode: "drawer" | "back") => sent.push(mode) };
  assert.equal(edgeSwipeChoosable(), false);
  fakeWindow.FlowplanApp = { platform: "ios", version: "1.0.12" };
  assert.equal(edgeSwipeChoosable(), false);
  // An older app: nothing to call, nothing breaks.
  reportEdgeSwipe();
  fakeWindow.FlowplanApp = { platform: "ios", version: "1.1.0", edgeSwipe: (mode: "drawer" | "back") => sent.push(mode) };
  assert.equal(edgeSwipeChoosable(), true);
  reportEdgeSwipe();
  setEdgeSwipePref("back");
  reportEdgeSwipe();
  assert.deepEqual(sent, ["drawer", "back"]);
  // An app whose call throws does not break the page.
  fakeWindow.FlowplanApp = { platform: "ios", version: "1.1.0", edgeSwipe: () => { throw new Error("x"); } };
  reportEdgeSwipe();
  setEdgeSwipePref("drawer");
  delete fakeWindow.FlowplanApp;
});

test("the overlay's width is kept per device, apart from the docked width", () => {
  assert.equal(readOverlayWidth(store), null);
  store.setItem(SIDEBAR_WIDTH_KEY, "300");
  assert.equal(readOverlayWidth(store), null);
  writeOverlayWidth(store, 420);
  assert.equal(store.getItem(OVERLAY_WIDTH_KEY), "420");
  assert.equal(readOverlayWidth(store), 420);
  assert.equal(store.getItem(SIDEBAR_WIDTH_KEY), "300");
  // Within its bounds, also what an older version or a hand stored.
  writeOverlayWidth(store, 10_000);
  assert.equal(readOverlayWidth(store), OVERLAY_MAX);
  store.setItem(OVERLAY_WIDTH_KEY, "12");
  assert.equal(readOverlayWidth(store), OVERLAY_MIN);
  store.setItem(OVERLAY_WIDTH_KEY, "wide");
  assert.equal(readOverlayWidth(store), null);
  assert.equal(clampOverlay(333.4), 333);
  // Reset (double tap): the stylesheet's default again.
  writeOverlayWidth(store, null);
  assert.equal(store.getItem(OVERLAY_WIDTH_KEY), null);
  // Storage that throws (private mode): no width, no error.
  const broken = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => {} };
  assert.equal(readOverlayWidth(broken), null);
  writeOverlayWidth(broken, 300);
  assert.equal(readOverlayWidth(null), null);
});
