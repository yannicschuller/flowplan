// Full screen never throws (#533): a wrapped requestFullscreen that returns
// nothing or throws, a refused promise, an element no longer in the document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enterFullscreen, exitAnyFullscreen, fullscreenElement, leaveFullscreen, requestFullscreen, watchFullscreen } from "../lib/fullscreen";

const element = (requestFullscreen: () => unknown, isConnected = true) => ({ isConnected, requestFullscreen }) as unknown as Element;

test("entering full screen survives whatever the browser (or an extension) does", async () => {
  let calls = 0;
  // Returns nothing, as an extension's wrapper did.
  enterFullscreen(element(() => void calls++));
  // Throws.
  enterFullscreen(element(() => { calls++; throw new TypeError("Could not find the element that wants to be fullscreened"); }));
  // A refused promise is caught (no unhandled rejection).
  enterFullscreen(element(() => { calls++; return Promise.reject(new TypeError("Element is not connected")); }));
  assert.equal(calls, 3);
  // Not in the document, or nothing to call: not even asked.
  enterFullscreen(element(() => void calls++, false));
  enterFullscreen(null);
  enterFullscreen({ isConnected: true } as unknown as Element);
  assert.equal(calls, 3);
  await new Promise((r) => setTimeout(r, 10));
});

test("leaving full screen only when something is full screen, and never throwing", () => {
  const g = globalThis as unknown as { document?: unknown };
  const before = g.document;
  let calls = 0;
  try {
    g.document = { fullscreenElement: null, exitFullscreen: () => void calls++ };
    leaveFullscreen();
    assert.equal(calls, 0);
    g.document = { fullscreenElement: {}, exitFullscreen: () => { calls++; return undefined; } };
    leaveFullscreen();
    g.document = { fullscreenElement: {}, exitFullscreen: () => { calls++; throw new Error("no"); } };
    leaveFullscreen();
    assert.equal(calls, 2);
  } finally {
    g.document = before;
  }
});

test("requestFullscreen reports a grant only once the browser granted it (#730)", async () => {
  // Granted.
  assert.equal(await requestFullscreen(element(() => Promise.resolve())), true);
  // Refused, thrown, or nothing returned (old webkit, extension wrappers): no grant.
  assert.equal(await requestFullscreen(element(() => Promise.reject(new TypeError("Permissions check failed")))), false);
  assert.equal(await requestFullscreen(element(() => { throw new Error("no"); })), false);
  assert.equal(await requestFullscreen(element(() => undefined)), false);
  // Not in the document, or nothing to call.
  assert.equal(await requestFullscreen(element(() => Promise.resolve(), false)), false);
  assert.equal(await requestFullscreen(null), false);
  // The webkit-prefixed call where the standard one is missing.
  let webkit = 0;
  const old = { isConnected: true, webkitRequestFullscreen: () => { webkit++; return Promise.resolve(); } } as unknown as Element;
  assert.equal(await requestFullscreen(old), true);
  assert.equal(webkit, 1);
});

test("fullscreenElement and exitAnyFullscreen know the webkit names", () => {
  const g = globalThis as unknown as { document?: unknown };
  const before = g.document;
  let exits = 0;
  try {
    const el = {};
    g.document = { fullscreenElement: null, webkitFullscreenElement: el, webkitExitFullscreen: () => void exits++ };
    assert.equal(fullscreenElement(), el);
    exitAnyFullscreen();
    assert.equal(exits, 1);
    g.document = { fullscreenElement: null, webkitFullscreenElement: null, webkitExitFullscreen: () => void exits++ };
    assert.equal(fullscreenElement(), null);
    exitAnyFullscreen();
    assert.equal(exits, 1);
  } finally {
    g.document = before;
  }
});

test("watchFullscreen tells of every change, also of an end without a beginning, under the browser's name for it", () => {
  const g = globalThis as unknown as { document?: unknown };
  const before = g.document;
  const el = {};
  try {
    for (const [type, name] of [["fullscreenchange", "fullscreenElement"], ["webkitfullscreenchange", "webkitFullscreenElement"]]) {
      const target = Object.assign(new EventTarget(), { [name]: null as unknown });
      g.document = target;
      const seen: unknown[] = [];
      const stop = watchFullscreen((element) => void seen.push(element));
      target.dispatchEvent(new Event(type));
      target[name] = el;
      target.dispatchEvent(new Event(type));
      target.dispatchEvent(new Event("fullscreenerror"));
      stop();
      target.dispatchEvent(new Event(type));
      assert.deepEqual(seen, [null, el], type);
    }
  } finally {
    g.document = before;
  }
});
