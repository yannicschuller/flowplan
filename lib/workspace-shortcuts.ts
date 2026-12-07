// The workspace shortcuts and the numbers shown while holding the keys
// (#991).
//
// Ctrl/⌘ + Shift + 1 … 9 open the 1st … 9th workspace in the person's own
// order (lib/workspace-order.ts), in the browser and the desktop app. The
// digit counts by its physical key (event.code Digit1 … Digit9), so layouts
// where Shift + digit writes a symbol ("!", "§", "/" …) work alike, and
// never while an input method composes. On the Mac ⌘ ⇧ 3 / 4 / 5 belong to
// the system's screenshots and never reach the page, so ⌃ ⇧ 1 … 9 work there
// as well. In the editor ⌘/Ctrl + Shift + 7 / 8 / 9 stay its lists
// (numbered, bulleted, task list; lib/keymap.ts EDITOR_SHORTCUTS).
//
// Holding the keys about HOLD_MS shows numbers (like the Claude app):
// Ctrl/⌘ + Shift beside the workspaces (the sidebar's current one and the
// open workspace menu); in the desktop app ⌘/Ctrl alone on the tabs of
// the focused frame, matching ⌘/Ctrl + 1 … 8 and 9 for the last tab
// (components/frame-tabs.tsx). Any other key, a click, releasing a key,
// leaving the window or hiding the page takes them away, and they do not
// come back before every key is released – ⌘ + C never flashes numbers.
import { eventMatches, parseCombo, SHORTCUT_ACTIONS, type KeyLike, type Keymap } from "./keymap";

export const HOLD_MS = 400;
export const WORKSPACE_SHORTCUT_COUNT = 9;
// The editor's own Mod + Shift + digit shortcuts (lists).
export const EDITOR_SHIFT_DIGITS = new Set([7, 8, 9]);

type Modifiers = Pick<KeyLike, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

// Exactly the workspace chord: ⌘ ⇧ (or ⌃ ⇧) on the Mac, Ctrl + Shift elsewhere.
export function workspaceModifiers(e: Modifiers, mac: boolean): boolean {
  if (!e.shiftKey || e.altKey) return false;
  return mac ? e.metaKey !== e.ctrlKey : e.ctrlKey && !e.metaKey;
}
// Exactly the tab chord: ⌘ on the Mac, Ctrl elsewhere, nothing else.
export function tabModifiers(e: Modifiers, mac: boolean): boolean {
  if (e.shiftKey || e.altKey) return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

// The workspace (1 … 9) an event asks for, or null.
export function workspaceShortcut(e: KeyLike, mac: boolean): number | null {
  if (e.isComposing || e.key === "Process") return null;
  if (!workspaceModifiers(e, mac)) return null;
  const digit = /^Digit([1-9])$/.exec(e.code || "");
  return digit ? Number(digit[1]) : null;
}

// Whether the person gave one of their own shortcuts (lib/keymap.ts) this
// very digit combination: theirs comes first. A default that only happens
// to be typed with Shift + digit (⌘/ is Shift + 7 on German keyboards)
// does not count – the workspace wins there.
export function ownDigitShortcut(e: KeyLike, map: Keymap, mac: boolean): boolean {
  return SHORTCUT_ACTIONS.some((action) =>
    map[action].some((combo) => /^[1-9]$/.test(parseCombo(combo)?.key ?? "") && eventMatches(e, combo, mac)),
  );
}

// What the held modifiers ask to show: "workspaces" (Ctrl/⌘ + Shift),
// "tabs" (⌘/Ctrl alone, only where the tab shortcuts work) or nothing.
export type HeldChord = "workspaces" | "tabs" | null;
export function heldChord(e: Modifiers, mac: boolean, tabs: boolean): HeldChord {
  if (workspaceModifiers(e, mac)) return "workspaces";
  if (tabs && tabModifiers(e, mac)) return "tabs";
  return null;
}

const MODIFIER_KEYS = new Set(["Control", "Meta", "Alt", "Shift", "AltGraph", "OS", "Hyper", "Super", "Fn"]);
export const isModifierKey = (key: string) => MODIFIER_KEYS.has(key);

// The number of a workspace in the person's order (1 … 9), or null.
export function workspaceNumber(list: readonly { id: string }[], id: string): number | null {
  const at = list.findIndex((w) => w.id === id);
  return at >= 0 && at < WORKSPACE_SHORTCUT_COUNT ? at + 1 : null;
}

// The number a tab shows, as its shortcut opens it (lib/frame-tabs.ts nth):
// ⌘/Ctrl + 1 … 8 the first eight, 9 the last one.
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

export function holdKeyDown(s: HoldState, e: KeyLike & { repeat?: boolean }, mac: boolean, tabs: boolean): HoldState {
  if (!isModifierKey(e.key)) return { armed: null, shown: null, spoiled: true };
  if (s.spoiled) return s;
  const chord = heldChord(e, mac, tabs);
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
