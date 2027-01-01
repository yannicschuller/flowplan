// The overview of the shortcuts (components/keyboard-shortcuts.tsx) and the
// hints elsewhere (lib/keyboard-hints.ts) name only keys that work.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fixedShortcutGroups } from "../components/keyboard-shortcuts";
import { IconButton } from "../components/ui-kit/controls";
import { DEFAULT_KEYMAP, preferredCombo, setKeymapOverrides, setSingleKeys } from "../lib/keymap";

const en = (_de: string, text: string) => text.split("||")[0];
const groups = (on: boolean, mac = false) => fixedShortcutGroups(en, false, mac, DEFAULT_KEYMAP, on);
const keysOf = (list: ReturnType<typeof groups>, title: string) => Object.fromEntries(list.find((g) => g.title === title)!.items.map((i) => [i.label, i.keys]));

test("the overview has the keys of a database table and all of a study session", () => {
  const table = keysOf(groups(true), "Database table");
  assert.deepEqual(table["Move between cells"], ["↑", "↓", "←", "→"]);
  assert.deepEqual(table["First / last record"], ["Ctrl + Home", "Ctrl + End"]);
  const study = Object.values(keysOf(groups(true), "Flashcards")).flat();
  for (const key of ["Space", "1", "4", "A", "E", "H", "S", "-", "@", "Ctrl + 1", "Ctrl + 4", "I", "Z", "Ctrl + Z", "Esc"]) assert.ok(study.includes(key), key);
});

test("single keys that are switched off are not in the overview; what has another key keeps it", () => {
  const off = groups(false);
  assert.ok(off.length === groups(true).length, "no whole group is only single keys");
  for (const group of off)
    for (const { label, keys } of group.items) {
      assert.ok(keys.length, label);
      // "/" and "@" typed in the editor are text, not shortcuts.
      if (group.title === "Editor" && ["Blocks and commands", "Mention people, pages and dates"].includes(label)) continue;
      for (const key of keys) assert.doesNotMatch(key, /^(Shift \+ )?[A-Z0-9/#@+−-]$/, `${group.title}: ${label}`);
    }
  assert.deepEqual(keysOf(off, "Mail")["Delete"], ["Delete"]);
  assert.deepEqual(keysOf(off, "Flashcards")["Undo the last rating or card action"], ["Ctrl + Z"]);
  assert.deepEqual(keysOf(off, "Open database record")["Previous / next record of the view"], ["Alt + ↑", "Alt + ↓"]);
  assert.equal(keysOf(off, "Timeline")["Jump to today"], undefined);
});

test("a button names its single key only while it works", () => {
  const button = () => renderToStaticMarkup(createElement(IconButton, { label: "Reply", icon: null, shortcut: "R" }));
  assert.match(button(), /aria-keyshortcuts="R"/);
  setKeymapOverrides({ back: ["B"] });
  setSingleKeys(false);
  try {
    assert.doesNotMatch(button(), /aria-keyshortcuts/);
    assert.match(button(), /title="Reply"/);
    assert.equal(preferredCombo("back", false), "");
  } finally {
    setSingleKeys(true);
    setKeymapOverrides(null);
  }
});
