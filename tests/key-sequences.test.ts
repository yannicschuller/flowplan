// Key sequences of the keymap (#967): "G T" is G, then T – My tasks, Home
// and Inbox by default; within SEQUENCE_TIMEOUT_MS, never while typing,
// conflicts with single keys found, customisable and stored per person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import {
  actionsUsing,
  allConflicts,
  cleanOverrides,
  comboSteps,
  conflictsOf,
  DEFAULT_KEYMAP,
  formatCombo,
  isSequence,
  needsModifier,
  normalizeCombo,
  platformCombo,
  resolveKeymap,
  SEQUENCE_TIMEOUT_MS,
  sequenceForEvent,
  type KeyLike,
  type SequenceState,
} from "../modules/ui/keymap";
import { appKeyCommands } from "../modules/mobile/app-shortcuts";

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key: k,
  code: /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : "",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});
// Presses keys one after the other (at the given times), as the global handler does.
function press(map = DEFAULT_KEYMAP, keys: [KeyLike, number][], typing = false, mac = false) {
  let pending: SequenceState = null;
  const actions: (string | null)[] = [];
  for (const [k, at] of keys) {
    const r = sequenceForEvent(k, map, mac, typing, pending, at);
    pending = r.pending;
    actions.push(r.action);
  }
  return { actions, pending };
}

test("#967: sequences are written as two steps", () => {
  assert.deepEqual(DEFAULT_KEYMAP.goTasks, ["G T"]);
  assert.deepEqual(DEFAULT_KEYMAP.goHome, ["G H"]);
  assert.deepEqual(DEFAULT_KEYMAP.goInbox, ["G I"]);
  assert.equal(normalizeCombo("g t"), "G T");
  assert.equal(normalizeCombo("  g   i "), "G I");
  assert.equal(normalizeCombo("Mod + K"), "Mod+K", "spaces around + stay one step");
  assert.equal(normalizeCombo("mod+k g"), "Mod+K G");
  assert.deepEqual(comboSteps("G T"), ["G", "T"]);
  for (const bad of ["G T X", "G Mod+", "G  +"]) assert.equal(normalizeCombo(bad), null, bad);
  assert.ok(isSequence("G T") && !isSequence("Mod+K"));
  assert.equal(platformCombo("Mod+K G", true), "Meta+K G");
  // "G dann T" / "G then T" in the page's language (German on the server).
  assert.equal(formatCombo("G T", false), "G dann T");
  assert.equal(formatCombo("Mod+K G", true), "⌘ K dann G");
  assert.ok(needsModifier("G T"));
  assert.ok(!needsModifier("Mod+K G"));
});

test("#967: G, then T / H / I, within the time out", () => {
  assert.deepEqual(press(undefined, [[key("g"), 0], [key("t"), 400]]).actions, [null, "goTasks"]);
  assert.deepEqual(press(undefined, [[key("g"), 0], [key("h"), 10]]).actions, [null, "goHome"]);
  assert.deepEqual(press(undefined, [[key("G", { shiftKey: true }), 0], [key("i"), 10]]).actions, [null, null], "Shift+G is another key");
  assert.deepEqual(press(undefined, [[key("g"), 0], [key("i"), SEQUENCE_TIMEOUT_MS]]).actions, [null, "goInbox"]);
  // Too late: T on its own is nothing.
  assert.deepEqual(press(undefined, [[key("g"), 0], [key("t"), SEQUENCE_TIMEOUT_MS + 1]]).actions, [null, null]);
  // A modifier on the way changes nothing; another key ends the sequence.
  assert.deepEqual(press(undefined, [[key("g"), 0], [key("Shift", { shiftKey: true }), 5], [key("t"), 10]]).actions, [null, null, "goTasks"]);
  assert.deepEqual(press(undefined, [[key("g"), 0], [key("x"), 5], [key("t"), 10]]).actions, [null, null, null]);
  // G G T: the second G starts again.
  assert.deepEqual(press(undefined, [[key("g"), 0], [key("g"), 5], [key("t"), 10]]).actions, [null, null, "goTasks"]);
  // A single combination still works while a sequence waits.
  assert.deepEqual(press(undefined, [[key("g"), 0], [key("k", { ctrlKey: true }), 5]]).actions, [null, "search"]);
  // Mac and Windows/Linux alike.
  assert.deepEqual(press(undefined, [[key("g"), 0], [key("t"), 5]], false, true).actions, [null, "goTasks"]);
  // A non-Latin layout: the physical key (#319).
  assert.deepEqual(press(undefined, [[{ ...key("п"), code: "KeyG" }, 0], [{ ...key("е"), code: "KeyT" }, 5]]).actions, [null, "goTasks"]);
});

test("#967: never while typing in a field or the editor", () => {
  const typed = press(undefined, [[key("g"), 0], [key("t"), 5]], true);
  assert.deepEqual(typed.actions, [null, null]);
  assert.equal(typed.pending, null, "G in a field starts nothing");
  // Started outside, the second key typed in a field does not complete it.
  let r = sequenceForEvent(key("g"), DEFAULT_KEYMAP, false, false, null, 0);
  r = sequenceForEvent(key("t"), DEFAULT_KEYMAP, false, true, r.pending, 5);
  assert.equal(r.action, null);
  // Sequences starting with a modifier work in fields too.
  const map = resolveKeymap({ goTasks: ["Mod+K T"], search: [] });
  assert.deepEqual(press(map, [[key("k", { ctrlKey: true }), 0], [key("t", { ctrlKey: true }), 5]], true).actions, [null, null]);
  assert.deepEqual(press(map, [[key("k", { ctrlKey: true }), 0], [key("t"), 5]], false).actions, [null, "goTasks"]);
});

test("#967: no conflicts by default; a single key on the first step is one", () => {
  assert.deepEqual(allConflicts(DEFAULT_KEYMAP, false), {});
  assert.deepEqual(allConflicts(DEFAULT_KEYMAP, true), {});
  const map = resolveKeymap({ theme: ["G"] });
  assert.deepEqual(conflictsOf(map, "theme", false).map((c) => (c.kind === "action" ? c.with : c.kind)), ["goTasks", "goHome", "goInbox"]);
  assert.deepEqual(conflictsOf(map, "goTasks", false), [{ combo: "G T", kind: "action", with: "theme" }]);
  assert.deepEqual(actionsUsing(map, "G T", false, "goHome"), ["theme", "goTasks"]);
  // The single key wins while both exist.
  assert.deepEqual(press(map, [[key("g"), 0], [key("t"), 5]]).actions, ["theme", null]);
  // Two sequences with the same first key do not collide.
  assert.deepEqual(actionsUsing(DEFAULT_KEYMAP, "G X", false), []);
  // A sequence starting with an editor or browser combination is flagged.
  assert.deepEqual(conflictsOf(resolveKeymap({ goHome: ["Mod+B H"] }), "goHome", false), [{ combo: "Mod+B H", kind: "editor", with: "bold" }]);
  // The apps' hardware keyboard list leaves sequences out.
  assert.ok(!appKeyCommands(DEFAULT_KEYMAP, String).some((c) => c.action.startsWith("go")));
});

test("#967: own sequences are cleaned and stored per person", async () => {
  assert.deepEqual(cleanOverrides({ goTasks: ["g  a"], goHome: ["G H"], goInbox: ["G I X"] }), { goTasks: ["G A"], goInbox: [] });
  assert.deepEqual(resolveKeymap({ goTasks: ["g a"] }).goTasks, ["G A"]);

  process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-key-sequences-"));
  const { run, id } = await import("../modules/platform/db");
  const { createWorkspace } = await import("../modules/workspaces/seed");
  const { command, bootstrap } = await import("../modules/api/api");
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "seq", "seq@example.test");
  const me: Identity = { id: uid, name: "seq", email: "seq@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(me.id, "Folgen");
  await command(me, { action: "shortcuts.save", set: { goTasks: ["g a"], goInbox: [] } });
  assert.deepEqual((await bootstrap(me, wid)).shortcuts, { goTasks: ["G A"], goInbox: [] });
  // Back to the default.
  await command(me, { action: "shortcuts.save", set: { goTasks: null } });
  assert.deepEqual((await bootstrap(me, wid)).shortcuts, { goInbox: [] });
  await assert.rejects(async () => await command(me, { action: "shortcuts.save", set: { goHome: ["G H X"] } }));
});
