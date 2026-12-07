// A microphone, camera or screen that would not start in a call (#952,
// lib/calls/media-errors.ts): the browser's DOMException becomes a helpful
// notice – never "Permission denied" – and a cancelled screen picker none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mediaNoticeCode, mediaNoticeText } from "../lib/calls/media-errors";

const browser = { desktop: false, desktopCalls: false };
const desktop = { desktop: true, desktopCalls: true };
const oldDesktop = { desktop: true, desktopCalls: false };
const fail = (name: string, message = "") => new DOMException(message, name);
const en = (_de: string, english: string) => english;
const de = (german: string) => german;

test("refused access names the setting to change", () => {
  assert.equal(mediaNoticeCode("camera", fail("NotAllowedError", "Permission denied"), browser), "media:camera:denied");
  assert.equal(mediaNoticeCode("microphone", fail("NotAllowedError", "Permission denied"), browser), "media:microphone:denied");
  assert.equal(mediaNoticeCode("camera", fail("SecurityError"), browser), "media:camera:denied");
  const camera = mediaNoticeText(en, "media:camera:denied")!;
  assert.match(camera, /^Camera not allowed\./);
  assert.match(camera, /Privacy & Security → Camera/);
  assert.match(mediaNoticeText(de, "media:camera:denied")!, /Datenschutz & Sicherheit → Kamera/);
  assert.match(mediaNoticeText(de, "media:screen:denied")!, /Bildschirm- und Systemaudioaufnahme/);
  assert.doesNotMatch(camera, /Permission denied/);
});

test("the screen: a cancelled picker is no error, a refusal of the system is", () => {
  assert.equal(mediaNoticeCode("screen", fail("NotAllowedError", "Permission denied"), browser), null);
  assert.equal(mediaNoticeCode("screen", fail("AbortError"), browser), null);
  assert.equal(mediaNoticeCode("camera", fail("AbortError"), browser), null);
  assert.equal(mediaNoticeCode("screen", fail("NotAllowedError", "Permission denied by system"), browser), "media:screen:denied");
  // The desktop app has no picker to cancel.
  assert.equal(mediaNoticeCode("screen", fail("NotAllowedError", "Permission denied"), desktop), "media:screen:denied");
});

test("no device, a busy device, anything else", () => {
  assert.equal(mediaNoticeCode("camera", fail("NotFoundError"), browser), "media:camera:missing");
  assert.equal(mediaNoticeCode("microphone", fail("OverconstrainedError"), browser), "media:microphone:missing");
  assert.equal(mediaNoticeCode("camera", fail("NotReadableError", "Could not start video source"), browser), "media:camera:busy");
  assert.equal(mediaNoticeCode("camera", new Error("boom"), browser), "media:camera:failed");
  assert.equal(mediaNoticeCode("camera", "weird", browser), "media:camera:failed");
  assert.equal(mediaNoticeText(en, "media:camera:missing"), "No camera found. Connect one or choose another in the call's settings.");
  assert.equal(mediaNoticeText(en, "media:microphone:busy"), "The microphone is in use by another app.");
  assert.equal(mediaNoticeText(en, "media:screen:failed"), "Screen sharing could not be started.");
});

test("an older desktop app without calls is asked to update (camera and screen)", () => {
  assert.equal(mediaNoticeCode("camera", fail("NotAllowedError", "Permission denied"), oldDesktop), "media:camera:denied:update");
  assert.equal(mediaNoticeCode("screen", fail("NotSupportedError"), oldDesktop), "media:screen:missing:update");
  assert.equal(mediaNoticeCode("microphone", fail("NotAllowedError"), oldDesktop), "media:microphone:denied");
  assert.equal(mediaNoticeCode("camera", fail("NotAllowedError"), desktop), "media:camera:denied");
  assert.match(mediaNoticeText(en, "media:camera:denied:update")!, /^Camera not allowed\..* Update the desktop app to share your camera and screen\.$/);
  assert.match(mediaNoticeText(de, "media:screen:missing:update")!, /Aktualisiere die Desktop-App, um Kamera und Bildschirm zu teilen\.$/);
});

test("other notices are left alone", () => {
  assert.equal(mediaNoticeText(en, "recording:declined"), null);
  assert.equal(mediaNoticeText(en, "media:camera:strange"), null);
});
