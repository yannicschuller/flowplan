// "Back" for the apps (modules/settings-kit/app-back.ts): where a step back goes from every
// kind of place, and in a small DOM that open layers close first, the
// drawer before them, and the start page ends it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { locationKey, parentLocation, remember } from "../modules/settings-kit/app-back";

const A = "11111111-1111-4111-8111-111111111111",
  B = "22222222-2222-4222-8222-222222222222",
  R = "33333333-3333-4333-8333-333333333333",
  T = "44444444-4444-4444-8444-444444444444";

test("places: pages with their records and threads, settings areas, screens", () => {
  assert.equal(locationKey(""), "home");
  assert.equal(locationKey("#home"), "home");
  assert.equal(locationKey(`#page=${A}`), `page=${A}`);
  assert.equal(locationKey(`#page=${A}&row=${R}`), `page=${A}`);
  assert.equal(locationKey("#settings/account/passkeys"), "settings");
  // One screen for the settings and the instance (#532), old addresses too.
  assert.equal(locationKey("#settings/instance/monitoring"), "settings");
  assert.equal(locationKey("#admin/monitoring"), "settings");
  assert.equal(locationKey("#inbox"), "inbox");
  assert.equal(locationKey("#calendars"), "calendars");
  // Quick actions and broken links are no place.
  assert.equal(locationKey("#search"), null);
  assert.equal(locationKey("#page=nope"), null);
});

test("parts of a page close before the page is left", () => {
  assert.deepEqual(parentLocation(`page=${A}&row=${R}&thread=${T}`, [`page=${A}`]), { hash: `page=${A}&row=${R}`, pop: false });
  assert.deepEqual(parentLocation(`page=${A}&row=${R}`, [`page=${A}`]), { hash: `page=${A}`, pop: false });
  assert.deepEqual(parentLocation(`page=${A}&thread=${T}`, [`page=${A}`]), { hash: `page=${A}`, pop: false });
});

test("a section of the settings or the administration goes to its landing page", () => {
  assert.deepEqual(parentLocation("settings/account/passkeys", ["home", "settings"]), { hash: "settings", pop: false });
  assert.deepEqual(parentLocation("settings/instance/monitoring", ["settings"]), { hash: "settings", pop: false });
  assert.deepEqual(parentLocation("admin/monitoring", ["settings"]), { hash: "settings", pop: false });
  // The landing page goes where the person came from.
  assert.deepEqual(parentLocation("settings", [`page=${A}`, "settings"]), { hash: `page=${A}`, pop: true });
});

test("pages and screens go to the place before, finally home; home ends it", () => {
  assert.deepEqual(parentLocation(`page=${B}`, ["home", `page=${A}`, `page=${B}`]), { hash: `page=${A}`, pop: true });
  assert.deepEqual(parentLocation("inbox", ["inbox"]), { hash: "home", pop: true });
  assert.deepEqual(parentLocation(`page=${A}`, []), { hash: "home", pop: true });
  assert.equal(parentLocation("home", [`page=${A}`, "home"]), null);
  assert.equal(parentLocation("", []), null);
});

test("the list of places counts a place once in a row and stays short", () => {
  const stack: string[] = [];
  for (const hash of ["#home", `#page=${A}`, `#page=${A}&row=${R}`, `#page=${A}`, "#search", "#settings", "#settings/account"]) remember(stack, hash);
  assert.deepEqual(stack, ["home", `page=${A}`, "settings"]);
  for (let i = 0; i < 80; i++) remember(stack, i % 2 ? "#inbox" : "#tasks");
  assert.equal(stack.length, 50);
});

test("in the page: drawer, then dialogs, then the route; the app hears whether back is possible", async (t) => {
  const win: Window & { FlowplanNavigation?: { back(): boolean; canGoBack(): boolean } } = new Window({ url: "https://flowplan.test/#home" });
  t.after(() => win.happyDOM.close());
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const states: boolean[] = [];
  const globals = {
    window: win,
    document: win.document,
    location: win.location,
    KeyboardEvent: win.KeyboardEvent,
    MutationObserver: win.MutationObserver,
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  Object.assign(win, { FlowplanApp: { backState: (value: boolean) => states.push(value) } });
  const { addBackCloser, installAppBack } = await import("../modules/settings-kit/app-back");
  const tick = () => t.mock.timers.tick(5);
  const hashChange = (hash: string) => {
    win.location.hash = hash;
    win.dispatchEvent(new win.HashChangeEvent("hashchange"));
    tick();
  };
  const uninstall = installAppBack();
  const nav = win.FlowplanNavigation;
  if (!nav) throw new Error("Missing FlowplanNavigation");
  tick();
  assert.equal(nav.canGoBack(), false);
  assert.equal(nav.back(), false);
  hashChange(`page=${A}`);
  hashChange(`page=${A}&row=${R}`);
  assert.equal(nav.canGoBack(), true);
  assert.equal(states.at(-1), true);

  // A Radix dialog: Escape goes to it, the route stays.
  const dialog = win.document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("data-state", "open");
  win.document.body.append(dialog);
  let escapes = 0;
  win.document.addEventListener("keydown", (e) => {
    if ("key" in e && e.key === "Escape") {
      escapes++;
      dialog.remove();
    }
  }, true);
  // The drawer was opened after it: it closes first.
  let drawer = true;
  const removeCloser = addBackCloser(() => {
    drawer = false;
    removeCloser();
  });
  assert.equal(nav.back(), true);
  assert.equal(drawer, false);
  assert.equal(escapes, 0);
  assert.equal(nav.back(), true);
  assert.equal(escapes, 1);
  assert.equal(win.location.hash, `#page=${A}&row=${R}`);
  t.mock.timers.tick(200);
  assert.equal(win.location.hash, `#page=${A}&row=${R}`);

  // The record closes, then the page goes home.
  assert.equal(nav.back(), true);
  assert.equal(win.location.hash, `#page=${A}`);
  win.dispatchEvent(new win.HashChangeEvent("hashchange"));
  assert.equal(nav.back(), true);
  assert.equal(win.location.hash, "#home");
  win.dispatchEvent(new win.HashChangeEvent("hashchange"));
  tick();
  assert.equal(nav.back(), false);
  assert.equal(states.at(-1), false);

  // A modal that ignores Escape is left by its route.
  hashChange(`page=${B}`);
  const stubborn = win.document.createElement("div");
  stubborn.setAttribute("aria-modal", "true");
  win.document.body.append(stubborn);
  assert.equal(nav.back(), true);
  assert.equal(win.location.hash, `#page=${B}`);
  t.mock.timers.tick(200);
  assert.equal(win.location.hash, "#home");
  uninstall();
  assert.equal(win.FlowplanNavigation, undefined);
});
