import assert from "node:assert/strict";
import { test } from "node:test";
import { appViewportContent, fieldZoomViewportContent, isMobileApp, zoomsIntoFields } from "../lib/app-zoom";

test("the app is recognised by FlowplanApp or its user agent", () => {
  assert.equal(isMobileApp({ FlowplanApp: {} }, "Mozilla/5.0"), true);
  assert.equal(isMobileApp({}, "Mozilla/5.0 FlowplanMobile/1.2"), true);
  assert.equal(isMobileApp({}, "Mozilla/5.0 (iPhone) Safari"), false);
  assert.equal(isMobileApp(undefined, "Mozilla/5.0"), false);
});

test("the app viewport turns zooming off and keeps the rest", () => {
  assert.equal(
    appViewportContent("width=device-width, initial-scale=1, viewport-fit=cover"),
    "width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no",
  );
  assert.equal(
    appViewportContent("width=device-width, maximum-scale=5, user-scalable=yes"),
    "width=device-width, maximum-scale=1, user-scalable=no",
  );
});

test("Safari on iPhone and iPad does not zoom into fields, other browsers keep their viewport", () => {
  assert.equal(zoomsIntoFields("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1", 5), true);
  // An iPad asks for desktop sites and calls itself a Mac.
  assert.equal(zoomsIntoFields("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 5), true);
  assert.equal(zoomsIntoFields("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 0), false);
  assert.equal(zoomsIntoFields("Mozilla/5.0 (Linux; Android 15) Chrome/141 Mobile", 5), false);
  // Pinching stays: never user-scalable=no.
  assert.equal(fieldZoomViewportContent("width=device-width, initial-scale=1, viewport-fit=cover"), "width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1");
});
