// The shell height in Safari on iPhone and iPad (#777, lib/shell-viewport.ts):
// where it follows the visual viewport, and what a measurement writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextShellHeight, shellViewportApplies } from "../lib/shell-viewport";

const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const ipad = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";

test("only a browser on iPhone or iPad, not the app or the installed web app", () => {
  const env = { maxTouchPoints: 5, app: false, standalone: false };
  assert.equal(shellViewportApplies({ ...env, userAgent: iphone }), true);
  assert.equal(shellViewportApplies({ ...env, userAgent: ipad }), true);
  assert.equal(shellViewportApplies({ ...env, userAgent: ipad, maxTouchPoints: 0 }), false, "a Mac");
  assert.equal(shellViewportApplies({ ...env, userAgent: android }), false);
  assert.equal(shellViewportApplies({ ...env, userAgent: iphone, app: true }), false);
  assert.equal(shellViewportApplies({ ...env, userAgent: iphone, standalone: true }), false);
});

test("the visual viewport's height, written only when it changed", () => {
  assert.deepEqual(nextShellHeight(null, { height: 664.4, scale: 1, keyboardOpen: false }), { set: 664 });
  assert.equal(nextShellHeight(664, { height: 664.2, scale: 1, keyboardOpen: false }), "keep");
  assert.deepEqual(nextShellHeight(664, { height: 745, scale: 1, keyboardOpen: false }), { set: 745 });
});

test("zoomed in it stays, with the keyboard open it is removed (100dvh, as before)", () => {
  assert.equal(nextShellHeight(745, { height: 300, scale: 2, keyboardOpen: false }), "keep");
  assert.equal(nextShellHeight(745, { height: 400, scale: 1, keyboardOpen: true }), "remove");
  assert.equal(nextShellHeight(null, { height: 400, scale: 1, keyboardOpen: true }), "keep");
  assert.equal(nextShellHeight(745, { height: 0, scale: 1, keyboardOpen: false }), "keep");
});
