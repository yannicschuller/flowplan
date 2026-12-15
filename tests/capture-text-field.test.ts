// Quick capture's text field on phones (#1119, modules/capture/capture-text-field.ts):
// folded into "+ Text" until opened, remembered per device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAPTURE_TEXT_OPEN_KEY, captureTextShown, captureTextToggle, readCaptureTextOpen, writeCaptureTextOpen } from "../modules/capture/capture-text-field";

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => {
    map.set(k, v);
  }, map };
};

test("larger screens always show the field and offer no control", () => {
  for (const text of ["", "Notiz"]) {
    assert.equal(captureTextShown({ phone: false, open: false, text }), true);
    assert.equal(captureTextToggle({ phone: false, open: false, text }), null);
  }
});

test("on phones the field is folded until opened; an empty open one folds again", () => {
  assert.equal(captureTextShown({ phone: true, open: false, text: "" }), false);
  assert.equal(captureTextToggle({ phone: true, open: false, text: "" }), "open");
  assert.equal(captureTextShown({ phone: true, open: true, text: "" }), true);
  assert.equal(captureTextToggle({ phone: true, open: true, text: "" }), "close");
});

test("a field with text stays open – also text the AI put there while folded", () => {
  assert.equal(captureTextShown({ phone: true, open: true, text: "Gedanke" }), true);
  assert.equal(captureTextToggle({ phone: true, open: true, text: "Gedanke" }), null);
  assert.equal(captureTextShown({ phone: true, open: false, text: "Gedanke" }), true);
  assert.equal(captureTextToggle({ phone: true, open: false, text: "Gedanke" }), null);
});

test("the device remembers the choice; nothing stored or no storage means folded", () => {
  const store = memory();
  assert.equal(readCaptureTextOpen(store), false);
  writeCaptureTextOpen(true, store);
  assert.equal(store.map.get(CAPTURE_TEXT_OPEN_KEY), "1");
  assert.equal(readCaptureTextOpen(store), true);
  writeCaptureTextOpen(false, store);
  assert.equal(readCaptureTextOpen(store), false);
  assert.equal(readCaptureTextOpen(undefined), false);
  const broken = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  };
  assert.equal(readCaptureTextOpen(broken), false);
  assert.doesNotThrow(() => writeCaptureTextOpen(true, broken));
});
