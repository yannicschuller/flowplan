// The own order of the workspaces and its shortcuts (#991,
// modules/workspaces/workspace-order.ts, modules/workspaces/user-workspace-order.ts,
// modules/app-shell/workspace-shortcuts.ts): stored per person on the server, delivered
// in that order with the bootstrap; Ctrl/⌘ + Shift + 1 … 9 by the physical
// digit key; the numbers while the keys are held.
import { test } from "node:test";
import assert from "node:assert/strict";
import { statusOrZod } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bootstrap, Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-workspace-order-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const order = await import("../modules/workspaces/workspace-order");
const keys = await import("../modules/app-shell/workspace-shortcuts");
const { DEFAULT_KEYMAP, resolveKeymap } = await import("../modules/ui/keymap");
const { commandActions } = await import("../modules/api/openapi");
const { commandOverlay } = await import("../modules/app-shell/optimistic-commands");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const rejects = async <T>(fn: () => Promise<T>) =>
  await assert.rejects(fn, statusOrZod(400));
const ids = async (user: Identity) => (await bootstrap(user)).workspaces.map((w) => w.id);

test("the stored order: readable ids only, unique, bounded", () => {
  assert.deepEqual(order.workspaceOrderOf(null), []);
  assert.deepEqual(order.workspaceOrderOf("not json"), []);
  assert.deepEqual(order.workspaceOrderOf('{"a":1}'), []);
  assert.deepEqual(order.workspaceOrderOf('["b","a","b",3,"",null]'), ["b", "a"]);
  assert.deepEqual(order.workspaceOrderOf(["x"]), ["x"]);
  assert.equal(order.workspaceOrderOf(Array.from({ length: 1500 }, (_, i) => `w${i}`)).length, order.WORKSPACE_ORDER_MAX);
});

test("ordering: listed first as listed, the rest after them as they came", () => {
  const list = ["a", "b", "c", "d"].map((x) => ({ id: x }));
  const of = (o: string[] | null) => order.orderWorkspaces(list, o).map((w) => w.id);
  assert.deepEqual(of(null), ["a", "b", "c", "d"]);
  assert.deepEqual(of([]), ["a", "b", "c", "d"]);
  assert.deepEqual(of(["c", "a"]), ["c", "a", "b", "d"], "new or unlisted ones go to the end");
  assert.deepEqual(of(["gone", "d", "b", "c", "a"]), ["d", "b", "c", "a"], "ids no longer there are ignored");
});

test("moving: to an index and one step, clamped at the ends", () => {
  const list = ["a", "b", "c", "d"];
  assert.deepEqual(order.moveWorkspaceTo(list, "a", 2), ["b", "c", "a", "d"]);
  assert.deepEqual(order.moveWorkspaceTo(list, "d", 0), ["d", "a", "b", "c"]);
  assert.deepEqual(order.moveWorkspaceTo(list, "b", 99), ["a", "c", "d", "b"]);
  assert.deepEqual(order.moveWorkspaceTo(list, "x", 0), list);
  assert.deepEqual(order.stepWorkspace(list, "c", -1), ["a", "c", "b", "d"]);
  assert.deepEqual(order.stepWorkspace(list, "c", 1), ["a", "b", "d", "c"]);
  assert.deepEqual(order.stepWorkspace(list, "a", -1), list, "the first stays first");
  assert.deepEqual(order.stepWorkspace(list, "d", 1), list, "the last stays last");
  assert.equal(order.sameOrder(list, [...list]), true);
  assert.equal(order.sameOrder(list, ["b", "a", "c", "d"]), false);
});

test("each person arranges their own workspaces; the bootstrap lists them so; new ones go to the end", async () => {
  const anna = await account("order-anna"),
    ben = await account("order-ben"),
    eve = await account("order-eve");
  const one1 = await createWorkspace(anna.id, "Eins");
  const two = await createWorkspace(anna.id, "Zwei");
  const three = await createWorkspace(anna.id, "Drei");
  await run("INSERT INTO members VALUES(?,?,?)", two, ben.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", three, ben.id, "editor");
  const evesOwn = await createWorkspace(eve.id, "Eves");
  const before = await ids(anna);
  assert.deepEqual(new Set(before), new Set([one1, two, three]));
  const benBefore = await ids(ben);

  const wanted = [before[2], before[0], before[1]];
  // Someone else's workspace in the list is ignored, the rest keeps its place.
  const saved = await command(anna, { action: "profile.workspaceOrder", workspaceIds: [before[2], evesOwn, before[0]] });
  assert.deepEqual(saved, { workspaceIds: wanted });
  assert.deepEqual(await ids(anna), wanted);
  assert.deepEqual(await ids(ben), benBefore, "nobody else's order changes");
  const stored = (await one<{ workspace_order: string }>("SELECT workspace_order FROM users WHERE id=?", anna.id))!.workspace_order;
  assert.equal(stored.includes(evesOwn), false);

  // Without a wish, the first in the order opens.
  assert.equal((await bootstrap(anna)).workspace.id, wanted[0]);

  // A new workspace goes to the end.
  const four = await createWorkspace(anna.id, "Vier");
  assert.deepEqual(await ids(anna), [...wanted, four]);
  // A workspace one joins later goes after the arranged ones too (among
  // the unarranged, oldest first).
  await run("INSERT INTO members VALUES(?,?,?)", evesOwn, anna.id, "viewer");
  const joined = await ids(anna);
  assert.deepEqual(joined.slice(0, 3), wanted);
  assert.deepEqual(new Set(joined.slice(3)), new Set([four, evesOwn]));

  // Moving one more keeps the others.
  await command(anna, { action: "profile.workspaceOrder", workspaceIds: [evesOwn] });
  assert.deepEqual(await ids(anna), [evesOwn, ...wanted, four]);

  for (const bad of [undefined, "x", ["not-a-uuid"], [1], { a: 1 }])
    await rejects(() => command(anna, { action: "profile.workspaceOrder", workspaceIds: bad }));
  assert.deepEqual(await ids(anna), [evesOwn, ...wanted, four], "a rejected value changes nothing");

  // An unreadable stored value reads as no order.
  await run("UPDATE users SET workspace_order=? WHERE id=?", "{broken", anna.id);
  assert.equal((await ids(anna)).length, 5);
});

test("the command is documented and shown at once", () => {
  const doc = commandActions.find((a) => a.action === "profile.workspaceOrder");
  assert.ok(doc);
  const uuid = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
  assert.equal(doc!.input.safeParse({ action: "profile.workspaceOrder", workspaceIds: [uuid] }).success, true);
  assert.equal(doc!.input.safeParse({ action: "profile.workspaceOrder", workspaceIds: ["x"] }).success, false);
  const overlay = commandOverlay({ action: "profile.workspaceOrder", workspaceIds: ["c", "a"] }, { userId: "u", userName: "U", data: null });
  const workspaces: Bootstrap["workspaces"] = ["a", "b", "c"].map((x) => ({ id: x, name: x, icon: "", role: "owner", guest: 0 }));
  const user: Identity = { id: "u", name: "U", email: "u@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const boot: Bootstrap = { user, workspace: workspaces[0], workspaces, spaces: [], pages: [], favorites: [], members: [], notifications: [] };
  assert.deepEqual(overlay!.boot!(boot).workspaces.map((w) => w.id), ["c", "a", "b"]);
});

const ev = (over: Partial<KeyboardEvent> & { key: string; code?: string }) => ({
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  ...over,
});

test("Ctrl/⌘ + Shift + 1 … 9 by the physical digit key, whatever it writes", () => {
  // US: Shift + 2 writes "@"; German: Shift + 7 writes "/"; AZERTY: Shift + & writes "1".
  assert.equal(keys.workspaceShortcut(ev({ key: "@", code: "Digit2", ctrlKey: true, shiftKey: true }), false), 2);
  assert.equal(keys.workspaceShortcut(ev({ key: "/", code: "Digit7", ctrlKey: true, shiftKey: true }), false), 7);
  assert.equal(keys.workspaceShortcut(ev({ key: "1", code: "Digit1", ctrlKey: true, shiftKey: true }), false), 1);
  assert.equal(keys.workspaceShortcut(ev({ key: "(", code: "Digit9", metaKey: true, shiftKey: true }), true), 9);
  // On the Mac ⌃ ⇧ as well (⌘ ⇧ 3/4/5 are the system's screenshots).
  assert.equal(keys.workspaceShortcut(ev({ key: "#", code: "Digit3", ctrlKey: true, shiftKey: true }), true), 3);
  // Not: 0, the numpad, without Shift, with Alt, both ⌘ and ⌃, ⌘ off the Mac, while composing.
  assert.equal(keys.workspaceShortcut(ev({ key: ")", code: "Digit0", ctrlKey: true, shiftKey: true }), false), null);
  assert.equal(keys.workspaceShortcut(ev({ key: "End", code: "Numpad1", ctrlKey: true, shiftKey: true }), false), null);
  assert.equal(keys.workspaceShortcut(ev({ key: "2", code: "Digit2", ctrlKey: true }), false), null, "Ctrl + 2 is the desktop app's tab");
  assert.equal(keys.workspaceShortcut(ev({ key: "2", code: "Digit2", ctrlKey: true, altKey: true, shiftKey: true }), false), null);
  assert.equal(keys.workspaceShortcut(ev({ key: "2", code: "Digit2", ctrlKey: true, altKey: true }), false), null, "the editor's headings");
  assert.equal(keys.workspaceShortcut(ev({ key: "@", code: "Digit2", ctrlKey: true, metaKey: true, shiftKey: true }), true), null);
  assert.equal(keys.workspaceShortcut(ev({ key: "@", code: "Digit2", metaKey: true, shiftKey: true }), false), null);
  assert.equal(keys.workspaceShortcut(ev({ key: "Process", code: "Digit2", ctrlKey: true, shiftKey: true }), false), null);
  assert.equal(keys.workspaceShortcut(ev({ key: "@", code: "Digit2", ctrlKey: true, shiftKey: true, isComposing: true }), false), null);
  assert.deepEqual([...keys.EDITOR_SHIFT_DIGITS], [7, 8, 9], "the editor's lists keep 7, 8 and 9");
});

test("no clash with the default keymap; an own shortcut on the same combination comes first", () => {
  const german7 = ev({ key: "/", code: "Digit7", ctrlKey: true, shiftKey: true });
  assert.equal(keys.ownDigitShortcut(german7, DEFAULT_KEYMAP, false), false, "⌘/ (Shift + 7 in German) is no own digit shortcut");
  for (let n = 1; n <= 9; n++)
    assert.equal(keys.ownDigitShortcut(ev({ key: String(n), code: `Digit${n}`, ctrlKey: true, shiftKey: true }), DEFAULT_KEYMAP, false), false);
  const own = resolveKeymap({ theme: ["Mod+Shift+1"] });
  // AZERTY writes the digit with Shift: that is the combination the person recorded.
  assert.equal(keys.ownDigitShortcut(ev({ key: "1", code: "Digit1", ctrlKey: true, shiftKey: true }), own, false), true);
});

test("the numbers: which keys show which, and the tab numbers match ⌘/Ctrl + 1 … 9", () => {
  assert.equal(keys.heldChord({ ctrlKey: true, shiftKey: true, metaKey: false, altKey: false }, false, true), "workspaces");
  assert.equal(keys.heldChord({ ctrlKey: true, shiftKey: false, metaKey: false, altKey: false }, false, true), "tabs");
  assert.equal(keys.heldChord({ ctrlKey: true, shiftKey: false, metaKey: false, altKey: false }, false, false), null, "tabs only in the desktop app");
  assert.equal(keys.heldChord({ ctrlKey: false, shiftKey: false, metaKey: true, altKey: false }, true, true), "tabs");
  assert.equal(keys.heldChord({ ctrlKey: true, shiftKey: false, metaKey: false, altKey: false }, true, true), null, "⌃ alone on the Mac");
  assert.equal(keys.heldChord({ ctrlKey: true, shiftKey: false, metaKey: false, altKey: true }, false, true), "favorites", "Ctrl + Alt: the favourites");
  assert.equal(keys.heldChord({ ctrlKey: false, shiftKey: false, metaKey: true, altKey: true }, true, false), "favorites", "⌥ ⌘ on the Mac");
  assert.equal(keys.heldChord({ ctrlKey: true, shiftKey: true, metaKey: false, altKey: true }, false, true), null);
  assert.equal(keys.heldChord({ ctrlKey: false, shiftKey: false, metaKey: false, altKey: true }, false, true), null, "Alt alone");
  assert.deepEqual(Array.from({ length: 3 }, (_, i) => keys.tabBadge(i, 3)), [1, 2, 3]);
  assert.deepEqual(Array.from({ length: 11 }, (_, i) => keys.tabBadge(i, 11)), [1, 2, 3, 4, 5, 6, 7, 8, null, null, 9]);
  assert.equal(keys.workspaceNumber([{ id: "a" }, { id: "b" }], "b"), 2);
  assert.equal(keys.workspaceNumber(Array.from({ length: 12 }, (_, i) => ({ id: `w${i}` })), "w9"), null);
});

test("holding: shown after the timer, gone with any other key and until all keys are released", () => {
  const ctrl = { key: "Control", ctrlKey: true, shiftKey: false, metaKey: false, altKey: false };
  const ctrlShift = { ...ctrl, key: "Shift", shiftKey: true };
  let s = keys.HOLD_IDLE;
  s = keys.holdKeyDown(s, ctrl, false, false);
  assert.equal(s.armed, null, "Ctrl alone in the browser: nothing");
  s = keys.holdKeyDown(s, ctrlShift, false, false);
  assert.equal(s.armed, "workspaces");
  assert.equal(s.shown, null, "not before the timer");
  assert.equal(keys.holdKeyDown(s, { ...ctrlShift, key: "Control" }, false, false), s, "a repeated modifier keeps the timer");
  s = keys.holdElapsed(s);
  assert.equal(s.shown, "workspaces");
  // Ctrl + Shift + 2: the numbers go.
  const digit = { ...ctrlShift, key: "@", code: "Digit2" };
  s = keys.holdKeyDown(s, digit, false, false);
  assert.deepEqual([s.armed, s.shown, s.spoiled], [null, null, true]);
  s = keys.holdKeyDown(s, ctrlShift, false, false);
  assert.equal(s.armed, null, "still held after another key: no numbers again");
  s = keys.holdKeyUp(s, { ...ctrl, ctrlKey: false, shiftKey: true });
  assert.equal(s.spoiled, true, "one of them still held");
  s = keys.holdKeyUp(s, { ...ctrl, ctrlKey: false });
  assert.deepEqual(s, keys.HOLD_IDLE);
  // ⌘ + C in the desktop app never flashes the tab numbers.
  s = keys.holdKeyDown(keys.HOLD_IDLE, { ...ctrl, key: "Meta", ctrlKey: false, metaKey: true }, true, true);
  assert.equal(s.armed, "tabs");
  s = keys.holdKeyDown(s, { ...ctrl, key: "c", ctrlKey: false, metaKey: true }, true, true);
  assert.equal(keys.holdElapsed(s).shown, null);
  // Letting go of a key before the timer: nothing shows.
  s = keys.holdKeyDown(keys.HOLD_IDLE, ctrlShift, false, false);
  s = keys.holdKeyUp(s, { ...ctrl, shiftKey: false });
  assert.equal(keys.holdElapsed(s).shown, null);
});

test("favourites: ⌥ ⌘ / Ctrl + Alt + 1 … 9 by the physical key; AltGr typing stays text; the editor's headings stay", () => {
  const fav = (over: Parameters<typeof ev>[0], mac = false) => keys.familyShortcut(ev(over), "favorites", mac);
  assert.equal(fav({ key: "¡", code: "Digit1", metaKey: true, altKey: true }, true), 1, "⌥ ⌘ 1 on the Mac, whatever ⌥ writes");
  assert.equal(fav({ key: "2", code: "Digit2", ctrlKey: true, altKey: true }), 2);
  assert.equal(fav({ key: "&", code: "Digit1", ctrlKey: true, altKey: true }), 1, "AZERTY: the key writes & without AltGr");
  // Windows: Ctrl + Alt is AltGr – a character typed with it stays text.
  assert.equal(fav({ key: "{", code: "Digit7", ctrlKey: true, altKey: true }), null, "German AltGr + 7");
  assert.equal(fav({ key: "²", code: "Digit2", ctrlKey: true, altKey: true }), null, "German AltGr + 2");
  const altGraph = { ...ev({ key: "8", code: "Digit8", ctrlKey: true, altKey: true }), getModifierState: (k: string) => k === "AltGraph" };
  assert.equal(keys.familyShortcut(altGraph, "favorites", false), null, "AltGraph reported");
  // Not: other chords, 0, composing.
  assert.equal(fav({ key: "2", code: "Digit2", ctrlKey: true, altKey: true, shiftKey: true }), null);
  assert.equal(fav({ key: "2", code: "Digit2", metaKey: true }, true), null);
  assert.equal(fav({ key: "0", code: "Digit0", ctrlKey: true, altKey: true }), null);
  assert.equal(fav({ key: "Process", code: "Digit2", ctrlKey: true, altKey: true }), null);
  // The editor keeps ⌘/Ctrl + Alt + 1 … 6 (headings) and ⌘/Ctrl + Shift + 7 … 9 (lists).
  assert.equal(keys.editorDigit(ev({ key: "1", code: "Digit1", ctrlKey: true, altKey: true }), false), true);
  assert.equal(keys.editorDigit(ev({ key: "7", code: "Digit7", ctrlKey: true, altKey: true }), false), false);
  assert.equal(keys.editorDigit(ev({ key: "/", code: "Digit7", metaKey: true, shiftKey: true }), true), true);
  assert.equal(keys.editorDigit(ev({ key: "@", code: "Digit2", ctrlKey: true, shiftKey: true }), false), false);
  assert.deepEqual([keys.favoriteNumber(0), keys.favoriteNumber(8), keys.favoriteNumber(9)], [1, 9, null]);
});

test("changed chords: the shortcuts and the held numbers follow them; ⌃ ⇧ only with the default", () => {
  const map = resolveKeymap({ favoriteDigits: ["Ctrl+Alt+Shift"], workspaceDigits: ["Mod+Alt+Shift"], tabDigits: ["Alt"] });
  // Off the Mac Ctrl + Alt + Shift is the workspaces' chord (Mod is Ctrl): they come first.
  assert.equal(keys.workspaceShortcut(ev({ key: "@", code: "Digit2", ctrlKey: true, altKey: true, shiftKey: true }), false, map), 2);
  assert.equal(keys.familyShortcut(ev({ key: "€", code: "Digit2", ctrlKey: true, altKey: true, shiftKey: true }), "favorites", true, map), 2, "⌃ ⌥ ⇧ on the Mac");
  assert.equal(keys.workspaceShortcut(ev({ key: "@", code: "Digit2", ctrlKey: true, shiftKey: true }), true, map), null, "⌃ ⇧ gone with an own chord");
  assert.equal(keys.workspaceShortcut(ev({ key: "@", code: "Digit2", metaKey: true, shiftKey: true }), true, map), null, "the old chord is free");
  assert.equal(keys.familyShortcut(ev({ key: "3", code: "Digit3", altKey: true }), "tabs", false, map), 3);
  assert.equal(keys.heldChord({ ctrlKey: false, shiftKey: false, metaKey: false, altKey: true }, false, true, map), "tabs");
  assert.equal(keys.heldChord({ ctrlKey: true, shiftKey: true, metaKey: false, altKey: false }, false, true, map), null, "Ctrl + Shift: nothing now");
  assert.equal(keys.heldChord({ ctrlKey: false, shiftKey: true, metaKey: true, altKey: true }, true, true, map), "workspaces");
  // No chord at all: nothing opens, nothing shows.
  const none = resolveKeymap({ favoriteDigits: [] });
  assert.equal(keys.familyShortcut(ev({ key: "2", code: "Digit2", ctrlKey: true, altKey: true }), "favorites", false, none), null);
  assert.equal(keys.heldChord({ ctrlKey: true, shiftKey: false, metaKey: false, altKey: true }, false, true, none), null);
  // Holding: ⌘ first (the tabs in the desktop app), then ⌥: the favourites.
  const cmd = { key: "Meta", ctrlKey: false, metaKey: true, altKey: false, shiftKey: false };
  let s = keys.holdKeyDown(keys.HOLD_IDLE, cmd, true, true);
  assert.equal(s.armed, "tabs");
  s = keys.holdKeyDown(s, { ...cmd, key: "Alt", altKey: true }, true, true);
  assert.equal(keys.holdElapsed(s).shown, "favorites");
  // ⌥ ⌘ I (the developer tools) never flashes them.
  s = keys.holdKeyDown(keys.holdElapsed(s), { ...cmd, key: "i", altKey: true }, true, true);
  assert.equal(keys.holdElapsed(s).shown, null);
});
