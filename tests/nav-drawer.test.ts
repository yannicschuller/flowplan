// The navigation drawer as shown (#1314, modules/app-shell/nav-drawer.ts): a change
// reaches its listeners at once and only when it is one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { navDrawerShown, showNavDrawer, subscribeNavDrawer } from "../modules/app-shell/nav-drawer";

test("showing and hiding the drawer tells the listeners once per change", () => {
  const seen: boolean[] = [];
  const off = subscribeNavDrawer(() => seen.push(navDrawerShown()));
  try {
    assert.equal(navDrawerShown(), false);
    assert.equal(showNavDrawer(true), true);
    assert.equal(showNavDrawer(true), false);
    assert.equal(navDrawerShown(), true);
    assert.equal(showNavDrawer(false), true);
    assert.deepEqual(seen, [true, false]);
  } finally {
    off();
  }
  showNavDrawer(true);
  assert.deepEqual(seen, [true, false], "unsubscribed");
  showNavDrawer(false);
});

test("a listener that unsubscribes while being told does not skip the others", () => {
  const calls: string[] = [];
  const offA = subscribeNavDrawer(() => {
    calls.push("a");
    offA();
  });
  const offB = subscribeNavDrawer(() => calls.push("b"));
  showNavDrawer(true);
  showNavDrawer(false);
  offB();
  assert.deepEqual(calls, ["a", "b", "b"]);
});
