// The digit shortcuts and the numbers shown while holding their keys
// (#991; the favourites).
//
// Three chords held with the digits 1 … 9, each changeable in the keyboard
// shortcut overview (modules/ui/keymap.ts DIGIT_ACTIONS – the chord changes, the
// digits stay):
// - the 1st … 9th workspace in the person's own order (modules/workspaces/workspace-
//   order.ts), by default Ctrl/⌘ + Shift. On the Mac ⌘ ⇧ 3 / 4 / 5 belong
//   to the system's screenshots and never reach the page, so ⌃ ⇧ 1 … 9 work
//   there as well while the default holds (keymap chordsFor);
// - in the desktop app the tabs of the focused frame, by default ⌘/Ctrl
//   alone: 1 … 8 and 9 for the last tab (modules/app-shell/ui/frame-tabs.tsx);
// - the 1st … 9th entry of "Favoriten" in the sidebar as shown (page
//   favourites, journals' "Heute" links, favourite records), by default
//   ⌥ ⌘ / Ctrl + Alt. Nothing on the Mac types with ⌥ ⌘, and AltGr is a key
//   of its own on Linux; on Windows Ctrl + Alt is AltGr, so a digit whose
//   AltGr writes a character there ("{" on German keyboards) stays that
//   character (digitShortcut) – the other digits open.
// The digit counts by its physical key (event.code Digit1 … Digit9), so
// layouts where Shift + digit writes a symbol ("!", "§", "/" …) work alike,
// and never while an input method composes. In the editor its own digit
// shortcuts stay its own (⌘/Ctrl + Shift + 7 / 8 / 9 the lists, ⌘/Ctrl +
// Alt + 1 … 6 the headings; editorDigit), and the person's own shortcuts
// on the same combination come first (ownDigitShortcut).
//
// Holding a chord about HOLD_MS shows the numbers (like the Claude app):
// beside the workspaces (the sidebar's current one and the open workspace
// menu), on the tabs, beside the favourites where their list is shown. Any
// other key, a click, releasing a key, leaving the window or hiding the
// page takes them away, and they do not come back before every key is
// released – ⌘ + C never flashes numbers.
import { chordsFor, DEFAULT_KEYMAP, EDITOR_SHORTCUTS, eventMatches, holdsChord, parseCombo, SHORTCUT_ACTIONS, type DigitAction, type KeyLike, type Keymap } from "@/modules/ui/keymap";

export const HOLD_MS = 400;
export const WORKSPACE_SHORTCUT_COUNT = 9;
export const FAVORITE_SHORTCUT_COUNT = 9;
// The editor's own Mod + Shift + digit shortcuts (lists).
export const EDITOR_SHIFT_DIGITS = new Set([7, 8, 9]);

type Modifiers = Pick<KeyLike, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

// What the held modifiers ask to show: the numbers of the workspaces, the
// tabs (only where the tab shortcuts work) or the favourites, or nothing.
export type HeldChord = "workspaces" | "tabs" | "favorites" | null;
export type DigitFamily = Exclude<HeldChord, null>;
export const FAMILY_ACTION = { workspaces: "workspaceDigits", tabs: "tabDigits", favorites: "favoriteDigits" } satisfies Record<DigitFamily, DigitAction>;

// Characters a digit key may write without AltGr (the digit; AZERTY's "&",
// "é", "(" …): with Ctrl + Alt off the Mac anything else is AltGr typing
// ("{", "²", "@", "~" …), which stays text.
const PLAIN_DIGIT_KEY = /^[\p{L}\p{Nd}&"'(\-_!§+]$/u;

// The digit (1 … 9) an event asks for with one of the chords, or null.
export function digitShortcut(e: KeyLike, chords: readonly string[], mac: boolean): number | null {
  if (e.isComposing || e.key === "Process") return null;
  const digit = /^Digit([1-9])$/.exec(e.code || "");
  if (!digit || !chords.some((chord) => holdsChord(e, chord, mac))) return null;
  if (!mac && e.ctrlKey && e.altKey) {
    if (e.getModifierState?.("AltGraph")) return null;
    if (!e.shiftKey && e.key.length === 1 && !PLAIN_DIGIT_KEY.test(e.key)) return null;
  }
  return Number(digit[1]);
}
// The 1st … 9th of a family an event asks for under the keymap, or null.
export function familyShortcut(e: KeyLike, family: DigitFamily, mac: boolean, map: Keymap = DEFAULT_KEYMAP): number | null {
  return digitShortcut(e, chordsFor(map, FAMILY_ACTION[family], mac), mac);
}
// The workspace (1 … 9) an event asks for, or null.
export function workspaceShortcut(e: KeyLike, mac: boolean, map: Keymap = DEFAULT_KEYMAP): number | null {
  return familyShortcut(e, "workspaces", mac, map);
}

// Whether the editor has a shortcut of its own on this digit combination
// (Mod + Shift + 7 a numbered list, Mod + Alt + 1 a heading …): it stays
// the editor's while writing there.
export function editorDigit(e: KeyLike, mac: boolean): boolean {
  const digit = /^Digit([1-9])$/.exec(e.code || "")?.[1];
  return !!digit && EDITOR_SHORTCUTS.some((s) => s.combo.endsWith(`+${digit}`) && holdsChord(e, s.combo.slice(0, -2), mac));
}

// Whether the person gave one of their own shortcuts (modules/ui/keymap.ts) this
// very digit combination: theirs comes first. A default that only happens
// to be typed with Shift + digit (⌘/ is Shift + 7 on German keyboards)
// does not count – the workspace wins there.
export function ownDigitShortcut(e: KeyLike, map: Keymap, mac: boolean): boolean {
  return SHORTCUT_ACTIONS.some((action) =>
    map[action].some((combo) => /^[1-9]$/.test(parseCombo(combo)?.key ?? "") && eventMatches(e, combo, mac)),
  );
}

// Which numbers the held modifiers ask for. Two families on one chord (a
// conflict the overview shows): the workspaces, then the favourites.
export function heldChord(e: Modifiers, mac: boolean, tabs: boolean, map: Keymap = DEFAULT_KEYMAP): HeldChord {
  const holds = (family: DigitFamily) => chordsFor(map, FAMILY_ACTION[family], mac).some((chord) => holdsChord(e, chord, mac));
  if (holds("workspaces")) return "workspaces";
  if (holds("favorites")) return "favorites";
  if (tabs && holds("tabs")) return "tabs";
  return null;
}

const MODIFIER_KEYS = new Set(["Control", "Meta", "Alt", "Shift", "AltGraph", "OS", "Hyper", "Super", "Fn"]);
export const isModifierKey = (key: string) => MODIFIER_KEYS.has(key);

// The number of a workspace in the person's order (1 … 9), or null.
export function workspaceNumber(list: readonly { id: string }[], id: string): number | null {
  const at = list.findIndex((w) => w.id === id);
  return at >= 0 && at < WORKSPACE_SHORTCUT_COUNT ? at + 1 : null;
}
// The number of the favourite at an index of the shown list (1 … 9), or null.
export function favoriteNumber(index: number): number | null {
  return index >= 0 && index < FAVORITE_SHORTCUT_COUNT ? index + 1 : null;
}

// The number a tab shows, as its shortcut opens it (modules/app-shell/frame-tabs.ts nth):
// 1 … 8 the first eight, 9 the last one.
export function tabBadge(index: number, count: number): number | null {
  if (index < 0 || index >= count) return null;
  if (index < 8) return index + 1;
  return index === count - 1 ? 9 : null;
}

// The state machine of the held keys, without timers or the DOM: feed it
// the events, it says what to show now and whether to (re)start the hold
// timer. `armed` is the chord waiting for its timer; `shown` is on screen.
export type HoldState = { armed: HeldChord; shown: HeldChord; spoiled: boolean };
export const HOLD_IDLE: HoldState = { armed: null, shown: null, spoiled: false };

export function holdKeyDown(s: HoldState, e: KeyLike & { repeat?: boolean }, mac: boolean, tabs: boolean, map: Keymap = DEFAULT_KEYMAP): HoldState {
  if (!isModifierKey(e.key)) return { armed: null, shown: null, spoiled: true };
  if (s.spoiled) return s;
  const chord = heldChord(e, mac, tabs, map);
  if (chord === s.armed || chord === s.shown) return s;
  return { armed: chord, shown: null, spoiled: false };
}
export function holdKeyUp(s: HoldState, e: Modifiers): HoldState {
  const none = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
  if (none) return HOLD_IDLE;
  // A key let go with others still held: nothing until all are released.
  return { armed: null, shown: null, spoiled: true };
}
export function holdElapsed(s: HoldState): HoldState {
  return s.armed && !s.spoiled ? { armed: null, shown: s.armed, spoiled: false } : s;
}
