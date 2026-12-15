import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanOverrides, normalizeKey, parseCombo } from "../modules/ui/keymap";
import { parseLibraryIcon } from "../modules/ui/icon-library";
import { cleanTagIcon, tagIconName } from "../modules/document-model/tag-look";
import { cleanRecognizedMap } from "../modules/shared/ink/recognized";

test("a shortcut naming an Object.prototype member is no key", () => {
  assert.equal(normalizeKey("constructor"), null);
  assert.equal(parseCombo("Mod+toString"), null);
  assert.deepEqual(cleanOverrides({ search: ["Mod+constructor"] }), { search: [] });
});

test("an icon naming an Object.prototype member is no library symbol", () => {
  assert.equal(parseLibraryIcon("icon:constructor:#646c79"), null);
  assert.equal(tagIconName("icon:constructor"), null);
  assert.equal(cleanTagIcon("icon:toString"), null);
  assert.deepEqual(parseLibraryIcon("icon:Star:#646c79"), { name: "Star", color: "#646c79" });
  assert.equal(cleanTagIcon("icon:Star"), "icon:Star");
});

test("recognized text under the page key __proto__ is dropped, as ink never stores that page", () => {
  assert.deepEqual(cleanRecognizedMap(JSON.parse('{"__proto__":"hidden","1":"seen"}')), { 1: "seen" });
});
