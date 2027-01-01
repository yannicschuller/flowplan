// The icon library's names in the interface's language: the page icon dialog
// and the whiteboard showed German colour names and search words to everyone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { libraryIconNames } from "../components/icon-names";
import { colorName } from "../lib/color-names";
import { libraryIcons } from "../components/library-icons";
import { iconColors, iconLibrary } from "../lib/icon-library";
import { translate } from "../lib/i18n";

const de = translate("de"), en = translate("en");

test("every symbol has a name of its own in German and English", () => {
  for (const t of [de, en]) {
    const icons = libraryIconNames(t);
    assert.deepEqual(icons.map((i) => i.name).sort(), Object.keys(libraryIcons).sort());
    assert.deepEqual(icons.map((i) => i.name).sort(), [...iconLibrary].sort());
    assert.equal(new Set(icons.map((i) => i.label)).size, icons.length);
  }
});

test("symbols are found by the words of the interface's language and by their English name", () => {
  const find = (t: typeof de, query: string) => libraryIconNames(t, query).map((i) => i.name);
  assert.deepEqual(find(de, " Ziel "), ["Flag", "Target"]);
  assert.deepEqual(find(en, "goal"), ["Flag", "Target"]);
  assert.deepEqual(find(en, "ziel"), []);
  assert.deepEqual(find(de, "target"), ["Target"]);
  // What the search field's placeholder suggests.
  for (const word of ["Ziel", "Team", "Kalender"]) assert.ok(find(de, word).length, word);
  for (const word of ["target", "team", "calendar"]) assert.ok(find(en, word).length, word);
});

test("the colours are named in the interface's language", () => {
  assert.deepEqual(iconColors.map(([, value]) => colorName(value, en)), ["Grey", "Blue", "Green", "Yellow", "Orange", "Red", "Pink", "Purple", "Brown", "Black"]);
  assert.equal(colorName("#646c79", de), "Grau");
});
