// The destination search of quick capture and "Aufgabe hinzufügen …" in My
// tasks (#1023, lib/capture-target-keys.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { captureFieldKey, captureSearchKey, filterCaptureTargets, stepCaptureTarget } from "../lib/capture-target-keys";

const key = (k: string, mods: Partial<{ shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; isComposing: boolean }> = {}) => ({
  key: k,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...mods,
});

test("in the field: Tab opens the search, Alt+↓/↑ switch; Shift+Tab and the rest are left alone", () => {
  assert.equal(captureFieldKey(key("Tab")), "open");
  assert.equal(captureFieldKey(key("Tab", { shiftKey: true })), null);
  assert.equal(captureFieldKey(key("Tab", { ctrlKey: true })), null);
  assert.equal(captureFieldKey(key("Tab", { isComposing: true })), null);
  assert.equal(captureFieldKey(key("ArrowDown", { altKey: true })), "next");
  assert.equal(captureFieldKey(key("ArrowUp", { altKey: true })), "previous");
  assert.equal(captureFieldKey(key("ArrowDown")), null);
  assert.equal(captureFieldKey(key("Enter")), null);
});

test("in the search: arrows move, Enter or Tab take, Esc closes", () => {
  assert.equal(captureSearchKey(key("ArrowDown")), "down");
  assert.equal(captureSearchKey(key("ArrowUp")), "up");
  assert.equal(captureSearchKey(key("Enter")), "choose");
  assert.equal(captureSearchKey(key("Tab")), "choose");
  assert.equal(captureSearchKey(key("Escape")), "close");
  assert.equal(captureSearchKey(key("a")), null);
});

test("filtering: every word in the name or the space, case and accents aside; the highlight goes round", () => {
  const list = [
    { name: "Meine Seite „Aufgaben“", space: "" },
    { name: "Projekte", space: "Büro" },
    { name: "Einkauf", space: "Privat" },
  ];
  const texts = (x: (typeof list)[number]) => [x.name, x.space];
  assert.deepEqual(filterCaptureTargets(list, "", texts), list);
  assert.deepEqual(filterCaptureTargets(list, "buro", texts).map((x) => x.name), ["Projekte"]);
  assert.deepEqual(filterCaptureTargets(list, "ein priv", texts).map((x) => x.name), ["Einkauf"]);
  assert.deepEqual(filterCaptureTargets(list, "xyz", texts), []);
  assert.equal(stepCaptureTarget(2, 1, 3), 0);
  assert.equal(stepCaptureTarget(0, -1, 3), 2);
  assert.equal(stepCaptureTarget(0, 1, 0), 0);
});
