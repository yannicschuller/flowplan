// The app-wide keyboard shortcuts as one keymap: the default combinations,
// the person's own ones (stored per user, lib/user-shortcuts.ts, command
// `shortcuts.save`), parsing, matching key events and finding conflicts.
// Every global shortcut handler asks matchAction(); the overlay in
// components/keyboard-shortcuts.tsx edits the overrides. Shortcuts inside
// the editor (TipTap marks …) stay as they are and are only listed.
//
// A combination is written as "Mod+Alt+N": modifiers first (Mod, Ctrl, Meta,
// Alt, Shift), then one key. "Mod" is ⌘ on Apple devices and Ctrl elsewhere.
// Recorded and stored combinations use Mod for that key, so one account's
// shortcuts work on a Mac and a PC alike; "Ctrl" and "Meta" stay for the
// other physical keys (⌃ on the Mac, the Windows key elsewhere).
//
// A sequence is two combinations pressed one after the other, written with
// a space: "G T" is G, then T (#967). The second key counts within
// SEQUENCE_TIMEOUT_MS; like any combination without Ctrl, ⌘ or Alt, a
// sequence of bare keys never counts while typing.
import { appleOS, currentOS } from "./device-os";
import { tr } from "./locale-tag";

export const SHORTCUT_ACTIONS = [
  "search",
  "find",
  "newPage",
  "capture",
  "shortcuts",
  "readMode",
  "sidebar",
  // The document list beside the tree (#1010).
  "docList",
  "focusMode",
  "comments",
  "ask",
  "theme",
  "splitView",
  "present",
  "journalToday",
  "foldAll",
  "unfoldAll",
  "back",
  "forward",
  // The screen #study, flashcards of all decks (no combination by default).
  "study",
  // Places, as sequences (#967): G, then T / H / I.
  "goTasks",
  "goHome",
  "goInbox",
  // An incoming call (#2099), only while it rings (lib/calls/ring-keys.ts).
  "callAccept",
  "callDecline",
] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];
// The digit shortcuts (#991 and the favourites): a chord of modifiers held
// with the digits 1 … 9 – the 1st … 9th workspace, tab (desktop app) or
// favourite (lib/workspace-shortcuts.ts). The person changes the chord, the
// digits stay; it is written as its modifiers alone ("Mod+Shift") and needs
// Ctrl, ⌘, the Windows key or Alt (Shift alone writes symbols).
export const DIGIT_ACTIONS = ["workspaceDigits", "tabDigits", "favoriteDigits"] as const;
export type DigitAction = (typeof DIGIT_ACTIONS)[number];
export type AnyShortcut = ShortcutAction | DigitAction;
export const ALL_SHORTCUTS: readonly AnyShortcut[] = [...SHORTCUT_ACTIONS, ...DIGIT_ACTIONS];
export const isDigitAction = (action: string): action is DigitAction => (DIGIT_ACTIONS as readonly string[]).includes(action);
export type Keymap = Record<AnyShortcut, string[]>;
// Only the actions that differ from the defaults; an empty list: no shortcut.
export type KeymapOverrides = Partial<Record<AnyShortcut, string[]>>;

export const DEFAULT_KEYMAP: Keymap = {
  search: ["Mod+K"],
  // Find on the page (components/find-in-page.tsx) instead of the
  // browser's: it also works in the desktop app and the apps.
  find: ["Mod+F"],
  newPage: ["Mod+N"],
  capture: ["Mod+Alt+N"],
  shortcuts: ["?", "Mod+/"],
  readMode: ["Mod+Alt+E"],
  sidebar: ["Mod+Alt+B"],
  // Not Mod+Alt+L: the lock screen on Linux desktops; not D: the Dock on the Mac.
  docList: ["Mod+Alt+V"],
  focusMode: ["Mod+Alt+Z"],
  comments: ["Mod+Alt+K"],
  // "KI fragen", the panel on the right (components/ai-ask.tsx). Not
  // Mod+Alt+I/J: the browser's developer tools and console.
  ask: ["Mod+Alt+A"],
  theme: [],
  splitView: ["Mod+Alt+S"],
  present: ["Mod+Alt+P"],
  // Today's page of the journal used last (#49). Not Mod+Alt+J/T/D: the
  // browser console on the Mac, a terminal on Linux, the Dock on the Mac.
  journalToday: ["Mod+Alt+Y"],
  // Fold or unfold every section of the open document (#71, lib/heading-
  // folds.ts): X closes, O opens. Not Mod+Alt+[ / ]: ⌥ turns the brackets
  // into other characters on the Mac (and needs them on German keyboards);
  // not U/L/W/D: the page source, a locked screen, closing windows, the Dock.
  foldAll: ["Mod+Alt+X"],
  unfoldAll: ["Mod+Alt+O"],
  // The place before and after (#125, lib/history-nav.ts): ⌘[ / ⌘] as in
  // Safari and Finder, Alt+← / Alt+→ as in the browsers on Windows and
  // Linux – each works on every system. Alt with an arrow moves by words
  // while typing: there it stays with the text (actionForEvent).
  back: ["Mod+[", "Alt+ArrowLeft"],
  forward: ["Mod+]", "Alt+ArrowRight"],
  study: [],
  // "Go to …" as in Gmail and GitHub (#967). G alone is nothing global, and
  // the canvases that take bare letters (whiteboard tools, timeline,
  // workflow) mark them handled, which starts no sequence.
  goTasks: ["G T"],
  goHome: ["G H"],
  goInbox: ["G I"],
  // An incoming call, also while writing, so never a bare key. A for accept
  // and D for decline as in Microsoft Teams (Ctrl+Shift+A / D), with Alt as
  // well: without it they belong to the browsers (search tabs, add-ons,
  // bookmark every tab), without Shift to "KI fragen" and the Dock on the
  // Mac. With all three they are free: macOS uses ⌥ ⇧ ⌘ with Q, V, Escape
  // and ⌫, the Linux desktops Ctrl+Alt+Shift with R, the arrows, Delete and
  // Page Up / Down, Windows only together with the Windows key. Where
  // AltGr+Shift types a character (Polish Ą), it stays that character
  // (eventKey).
  callAccept: ["Mod+Alt+Shift+A"],
  callDecline: ["Mod+Alt+Shift+D"],
  // ⌘ ⇧ / Ctrl + Shift + 1 … 9 (on the Mac ⌃ ⇧ as well while this default
  // holds: ⌘ ⇧ 3 … 5 are the system's screenshots).
  workspaceDigits: ["Mod+Shift"],
  // ⌘ / Ctrl + 1 … 9, in the desktop app only (the browser's own tabs).
  tabDigits: ["Mod"],
  // ⌥ ⌘ / Ctrl + Alt + 1 … 9. Nothing on the Mac types with ⌥ ⌘, and
  // AltGr is a key of its own on Linux. On Windows Ctrl + Alt is AltGr:
  // a digit whose AltGr writes a character in the layout (German 2 3 7 8
  // 9 → ² ³ { [ ]) stays that character (digitShortcut), the others open.
  favoriteDigits: ["Mod+Alt"],
};
// At most this many combinations per action.
export const MAX_COMBOS = 3;

// Shortcuts of the editor (TipTap and Flowplan's own), listed read-only and
// checked for conflicts with the global ones.
export const EDITOR_SHORTCUTS: { combo: string; id: string }[] = [
  { combo: "Mod+B", id: "bold" },
  { combo: "Mod+I", id: "italic" },
  { combo: "Mod+U", id: "underline" },
  { combo: "Mod+Shift+S", id: "strike" },
  { combo: "Mod+E", id: "code" },
  { combo: "Mod+Shift+E", id: "center" },
  { combo: "Mod+Shift+H", id: "highlight" },
  { combo: "Mod+Alt+H", id: "spoiler" },
  // A flashcard's gap (lib/cloze-mark.ts): a new number, with Shift the
  // number before.
  { combo: "Mod+Alt+G", id: "cloze" },
  { combo: "Mod+Alt+Shift+G", id: "cloze" },
  { combo: "Mod+.", id: "superscript" },
  { combo: "Mod+,", id: "subscript" },
  { combo: "Mod+Alt+F", id: "footnote" },
  { combo: "Mod+Alt+M", id: "comment" },
  { combo: "Mod+Shift+ArrowUp", id: "moveBlock" },
  { combo: "Mod+Shift+ArrowDown", id: "moveBlock" },
  { combo: "Mod+Alt+0", id: "paragraph" },
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ combo: `Mod+Alt+${n}`, id: "heading" })),
  { combo: "Mod+Shift+7", id: "orderedList" },
  { combo: "Mod+Shift+8", id: "bulletList" },
  { combo: "Mod+Shift+9", id: "taskList" },
  { combo: "Mod+Shift+B", id: "blockquote" },
  { combo: "Mod+Alt+C", id: "codeBlock" },
  { combo: "Mod+Z", id: "undo" },
  { combo: "Mod+Shift+Z", id: "redo" },
  { combo: "Mod+J", id: "ai" },
  { combo: "Mod+Alt+Enter", id: "foldSection" },
  // The link of the block with the cursor (#88). Was "align left" in
  // TipTap; the default alignment needs no shortcut.
  { combo: "Mod+Shift+L", id: "blockLink" },
  // A line becomes a task, a task goes to its next state (#201, as in
  // Obsidian). The editor takes it from the browser's address bar.
  { combo: "Mod+L", id: "taskStatus" },
];
// Combinations the browser keeps for itself (tabs, windows): a page cannot
// reliably use them.
export const BROWSER_RESERVED = [
  "Mod+W",
  "Mod+T",
  "Mod+Q",
  "Mod+Shift+T",
  "Mod+Shift+N",
  "Mod+Shift+W",
  "Mod+Tab",
  "Ctrl+Tab",
  "Mod+L",
  "Mod+R",
  "Mod+P",
  "F5",
];

export type Combo = {
  mod: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
};

const NAMED: Record<string, string> = {
  enter: "Enter",
  return: "Enter",
  escape: "Escape",
  esc: "Escape",
  space: "Space",
  " ": "Space",
  spacebar: "Space",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  plus: "Plus",
  "+": "Plus",
};
const MODIFIER_KEYS = new Set(["Control", "Meta", "Alt", "Shift", "AltGraph", "OS", "Hyper", "Super", "CapsLock", "Fn"]);
const PUNCTUATION = /^[!-/:-@[-`{-~§°´^]$/;

// One key in its written form: letters upper case, named keys spelled out,
// punctuation as the character. Null for keys that cannot be a shortcut.
export function normalizeKey(raw: string): string | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (NAMED[lower]) return NAMED[lower];
  if (/^[a-z]$/i.test(raw)) return raw.toUpperCase();
  if (/^[0-9]$/.test(raw)) return raw;
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(raw)) return raw.toUpperCase();
  if (PUNCTUATION.test(raw)) return raw;
  return null;
}
const isPunctuation = (key: string) => PUNCTUATION.test(key);

export function parseCombo(text: string): Combo | null {
  if (typeof text !== "string" || !text.trim() || text.length > 40) return null;
  // "Mod++" would be ambiguous: the plus key is written "Plus".
  const parts = text.trim().split("+").map((p) => p.trim());
  if (parts.some((p) => !p)) return null;
  const combo: Combo = { mod: false, ctrl: false, meta: false, alt: false, shift: false, key: "" };
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i],
      lower = part.toLowerCase(),
      last = i === parts.length - 1;
    const modifier =
      // ⌘ / Cmd is the Apple name of the platform modifier: stored as Mod,
      // so the combination works with Ctrl on Windows and Linux as well.
      lower === "mod" || lower === "cmd" || lower === "command" || lower === "⌘" ? "mod"
      : lower === "ctrl" || lower === "control" || lower === "strg" || lower === "⌃" ? "ctrl"
      : lower === "meta" || lower === "super" || lower === "win" ? "meta"
      : lower === "alt" || lower === "option" || lower === "opt" || lower === "⌥" ? "alt"
      : lower === "shift" || lower === "⇧" ? "shift"
      : null;
    if (modifier && !last) {
      if (combo[modifier]) return null;
      combo[modifier] = true;
      continue;
    }
    if (!last) return null;
    const key = normalizeKey(part);
    if (!key) return null;
    combo.key = key;
  }
  if (!combo.key) return null;
  // A character that needs Shift ("?") already says so.
  if (isPunctuation(combo.key)) combo.shift = false;
  return combo;
}

export function comboText(c: Combo): string {
  return [c.mod && "Mod", c.ctrl && "Ctrl", c.meta && "Meta", c.alt && "Alt", c.shift && "Shift", c.key].filter(Boolean).join("+");
}

// How long the second key of a sequence is awaited.
export const SEQUENCE_TIMEOUT_MS = 1200;
// The steps of a combination in written form: one, or two for a sequence
// ("G T"). Spaces around "+" belong to a step ("Mod + K"). Null when it is
// no combination.
export function comboSteps(text: string): string[] | null {
  if (typeof text !== "string" || !text.trim() || text.length > 40) return null;
  const steps = text.trim().replace(/\s*\+\s*/g, "+").split(/\s+/);
  if (steps.length > 2) return null;
  const out: string[] = [];
  for (const step of steps) {
    const c = parseCombo(step);
    if (!c) return null;
    out.push(comboText(c));
  }
  return out;
}
export const isSequence = (text: string) => (comboSteps(text)?.length ?? 0) > 1;

// The written form of a combination or sequence, or null when it is none.
export function normalizeCombo(text: string): string | null {
  return comboSteps(text)?.join(" ") ?? null;
}
// A digit chord ("Mod+Shift") in its written form, or null: modifiers only,
// at least one of Mod, Ctrl, Meta or Alt.
export function normalizeChord(text: string): string | null {
  if (typeof text !== "string" || !text.trim() || text.length > 40) return null;
  const c = parseCombo(`${text.trim().replace(/\s*\+\s*/g, "+")}+1`);
  if (!c || c.key !== "1" || !(c.mod || c.ctrl || c.meta || c.alt)) return null;
  return comboText({ ...c, key: "" }).replace(/\+$/, "");
}
// The written form for an action: a chord for the digit shortcuts, else a
// combination or sequence.
export function normalizeFor(action: AnyShortcut, text: string): string | null {
  return isDigitAction(action) ? normalizeChord(text) : normalizeCombo(text);
}

// The same combination on this platform with "Mod" spelled out, so
// "Mod+K" and "Ctrl+K" are recognised as equal off the Mac; a sequence
// step by step.
export function platformCombo(text: string, mac: boolean): string | null {
  const steps = comboSteps(text);
  if (!steps) return null;
  if (steps.length > 1) {
    const each = steps.map((step) => platformCombo(step, mac));
    return each.every(Boolean) ? each.join(" ") : null;
  }
  const c = parseCombo(steps[0]);
  if (!c) return null;
  return comboText({
    mod: false,
    ctrl: c.ctrl || (c.mod && !mac),
    meta: c.meta || (c.mod && mac),
    alt: c.alt,
    shift: c.shift,
    key: c.key,
  });
}

// Whether THIS device writes and presses shortcuts the Apple way (⌘ for Mod).
// Decided per device (lib/device-os.ts), never per account.
export function isMacPlatform(): boolean {
  return appleOS(currentOS());
}

// The parts of a key event the keymap needs (KeyboardEvent fits).
export type KeyLike = {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  getModifierState?(key: "AltGraph"): boolean;
  isComposing?: boolean;
};

// The US-layout character of the punctuation keys, by physical key. Used only
// when the layout writes a letter of another script there (Cyrillic "х" on
// the "[" key, #319); a Latin letter (German "ü" on the same key) or another
// character stays what it is.
const PUNCTUATION_CODES: Record<string, string> = {
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Backquote: "`",
};
const NON_LATIN_LETTER = /^(?=\p{L}$)\P{Script=Latin}$/u;

// The key of an event in written form. A Latin letter or digit counts as the
// layout writes it (Ctrl+Z on the key labelled Z, also with QWERTZ and
// AZERTY). Otherwise – a Cyrillic, Greek … letter (#319), or Alt (⌥ on the
// Mac turns letters into other characters) – the physical key decides,
// unless it was AltGr typing a character (Ctrl+Alt on Windows) or an input
// method composing text.
export function eventKey(e: KeyLike): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const direct = normalizeKey(e.key);
  if (direct && /^[A-Z0-9]$/.test(direct)) return direct;
  if (e.isComposing || e.key === "Process") return direct;
  const altGraph = !!e.getModifierState?.("AltGraph");
  const code = e.code || "";
  if (!altGraph) {
    const letter = code.match(/^Key([A-Z])$/);
    if (letter && (e.altKey || !direct)) return letter[1];
    const digit = code.match(/^(?:Digit|Numpad)([0-9])$/);
    // With Shift the character counts ("Mod+/" is Shift+7 on German keyboards).
    if (digit && ((e.altKey && !e.shiftKey) || !direct)) return digit[1];
    if (!direct && PUNCTUATION_CODES[code] && NON_LATIN_LETTER.test(e.key)) return PUNCTUATION_CODES[code];
  }
  return direct;
}

// The letter or digit a shortcut handler compares with ("z", "7"), lower
// case, found the same way as for the keymap (eventKey): the Latin letter
// of the layout, else the physical key – so Ctrl+Z also undoes with a
// Russian layout, where the key writes "я" (#319). Any other key (Enter,
// "?", "+") comes back as event.key, unchanged – except a non-Latin letter
// on a bracket, comma … key, which comes back as the US character ("[").
export function shortcutLetter(e: KeyLike): string {
  const key = eventKey(e);
  if (key && /^[A-Z0-9]$/.test(key)) return key.toLowerCase();
  if (key && key !== e.key && NON_LATIN_LETTER.test(e.key)) return key;
  return e.key;
}

// ---- "Kürzel aus einer Taste" (WCAG 2.1.4, #2033) ----
// Whether letters, digits and punctuation without Ctrl, ⌘ or Alt are
// shortcuts outside of text fields: on by default, kept per person beside
// the own combinations (lib/user-shortcuts.ts). Off, speech input or a slip
// of the hand archives no mail. Space, Enter, Escape, the arrows, Delete,
// Tab and the function keys stay, as does typing in fields and lists.
let singleKeys = true;
export const singleKeysOn = () => singleKeys;
// Whether an event is such a key while they are switched off. Every handler
// that listens for one asks this first.
export function singleKeyOff(e: KeyLike): boolean {
  if (singleKeys || e.ctrlKey || e.metaKey || e.altKey || e.key === " ") return false;
  return [...e.key].length === 1 || eventKey(e)?.length === 1;
}
// The same for a combination or sequence in written form, for hints.
export function isSingleKey(text: string): boolean {
  const c = parseCombo(comboSteps(text)?.[0] ?? "");
  return !!c && !c.mod && !c.ctrl && !c.meta && !c.alt && (c.key.length === 1 || c.key === "Plus");
}
export const singleComboOff = (text: string) => !singleKeys && isSingleKey(text);

// The combination an event presses, for recording a new shortcut.
export function comboFromEvent(e: KeyLike, mac: boolean): string | null {
  const key = eventKey(e);
  if (!key) return null;
  const punctuation = isPunctuation(key);
  return comboText({
    mod: mac ? e.metaKey : e.ctrlKey,
    ctrl: mac ? e.ctrlKey : false,
    meta: mac ? false : e.metaKey,
    alt: e.altKey,
    shift: e.shiftKey && !punctuation,
    key,
  });
}

export function eventMatches(e: KeyLike, text: string, mac: boolean): boolean {
  const c = parseCombo(text);
  if (!c) return false;
  const ctrl = c.ctrl || (c.mod && !mac),
    meta = c.meta || (c.mod && mac);
  if (e.ctrlKey !== ctrl || e.metaKey !== meta || e.altKey !== c.alt) return false;
  const key = eventKey(e);
  if (key !== c.key) return false;
  // "?" is typed with Shift on most keyboards and without on others.
  return isPunctuation(c.key) || e.shiftKey === c.shift;
}

// A combination without Ctrl, ⌘ or Alt is typed text while writing (a
// sequence: when its first step is).
export function needsModifier(text: string): boolean {
  const c = parseCombo(comboSteps(text)?.[0] ?? "");
  return !!c && !c.mod && !c.ctrl && !c.meta && !c.alt;
}
// Keys that move the cursor or delete: with any modifier they edit the text
// (Alt+← a word back, ⌘← to the line start), so they never count while typing.
const EDITING_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "Backspace", "Delete"]);
export function editsText(text: string): boolean {
  const c = parseCombo(comboSteps(text)?.[0] ?? "");
  return !!c && EDITING_KEYS.has(c.key);
}

export function resolveKeymap(overrides?: KeymapOverrides | null): Keymap {
  const map = { ...DEFAULT_KEYMAP };
  for (const action of ALL_SHORTCUTS) {
    const own = overrides?.[action];
    if (Array.isArray(own)) map[action] = own.flatMap((c) => normalizeFor(action, c) ?? []).slice(0, MAX_COMBOS);
  }
  return map;
}

// Overrides in their written form: unknown actions and invalid combinations
// dropped, duplicates removed, entries equal to the default left out.
export function cleanOverrides(input: unknown): KeymapOverrides {
  const out: KeymapOverrides = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const action of ALL_SHORTCUTS) {
    const value = (input as Record<string, unknown>)[action];
    if (!Array.isArray(value)) continue;
    const combos = [...new Set(value.flatMap((c) => (typeof c === "string" ? normalizeFor(action, c) ?? [] : [])))].slice(0, MAX_COMBOS);
    if (combos.join("|") === DEFAULT_KEYMAP[action].join("|")) continue;
    out[action] = combos;
  }
  return out;
}

// What a change of the own shortcuts sends (shortcuts.save, #945): only the
// actions that changed – their combinations, null for back to the default –
// merged on the server into the set as stored, so a shortcut changed
// meanwhile in another tab or app stays. "Alle zurücksetzen" sends the
// whole (empty) set instead.
export type ShortcutChange = { bindings: KeymapOverrides } | { set: Partial<Record<AnyShortcut, string[] | null>> } | { singleKeys: boolean };
export function shortcutChange(before: KeymapOverrides, after: KeymapOverrides): ShortcutChange {
  const set: Partial<Record<AnyShortcut, string[] | null>> = {};
  for (const action of ALL_SHORTCUTS) {
    const was = before[action],
      now = after[action];
    if (was === undefined ? now === undefined : now !== undefined && was.join("|") === now.join("|")) continue;
    set[action] = now ?? null;
  }
  return { set };
}

// Whether two combinations (platform form) get in each other's way: the
// same, or one is the first step of the other's sequence (it would run
// before the sequence could go on).
function clashes(a: string, b: string): boolean {
  if (a === b) return true;
  const [a1, a2] = a.split(" "),
    [b1, b2] = b.split(" ");
  return (!!a2 && !b2 && a1 === b) || (!!b2 && !a2 && b1 === a);
}
const clashing = (map: Keymap, action: ShortcutAction, at: string, mac: boolean) =>
  map[action].some((c) => {
    const other = platformCombo(c, mac);
    return !!other && clashes(at, other);
  });

export type Conflict =
  | { combo: string; kind: "action"; with: AnyShortcut }
  | { combo: string; kind: "editor"; with: string }
  | { combo: string; kind: "browser" };

// ---- The digit chords ----

// The chords of a digit action in effect: its own, and on the Mac ⌃ ⇧ for
// the workspaces as well while their default holds (⌘ ⇧ 3 … 5 are the
// system's screenshots).
export function chordsFor(map: Keymap, action: DigitAction, mac: boolean): string[] {
  const own = map[action];
  const fallback = action === "workspaceDigits" && mac && own.join("|") === DEFAULT_KEYMAP.workspaceDigits.join("|");
  return fallback ? [...own, "Ctrl+Shift"] : own;
}
// A chord on this platform with Mod spelled out ("Ctrl+Shift" off the Mac).
export function platformChord(chord: string, mac: boolean): string | null {
  const at = platformCombo(`${chord}+1`, mac);
  return at ? at.slice(0, -2) : null;
}
// The chord of a single combination with a digit 1 … 9 ("Ctrl+Alt" for
// "Mod+Alt+3" off the Mac), or null.
function digitComboChord(combo: string, mac: boolean): string | null {
  const at = platformCombo(combo, mac);
  const m = at && !at.includes(" ") ? /^(.+)\+[1-9]$/.exec(at) : null;
  return m ? m[1] : null;
}
const usesChord = (map: Keymap, action: DigitAction, at: string, mac: boolean) =>
  chordsFor(map, action, mac).some((c) => platformChord(c, mac) === at);
// Chords a page cannot rely on for the digits: ⌘/Ctrl alone and, off the
// Mac, Alt alone switch the browser's own tabs.
const browserChord = (at: string, mac: boolean) => (mac ? at === "Meta" : at === "Ctrl" || at === "Alt");
// How a chord reads: "⌥ ⌘" on the Mac, "Ctrl + Alt" elsewhere.
export function formatChord(chord: string, mac: boolean): string {
  return formatCombo(`${chord}+1`, mac).replace(mac ? / 1$/ : / \+ 1$/, "");
}
// The keys of a digit chord, as listed: "⌥ ⌘ 1", "…", "⌥ ⌘ 9".
export function chordKeys(chord: string, mac: boolean): string[] {
  return [formatCombo(`${chord}+1`, mac), "…", formatCombo(`${chord}+9`, mac)];
}

// What else a combination of an action collides with on this platform. For
// a digit chord: another digit chord, an action on the same chord with a
// digit, the browser's tabs. The editor's own digits (headings, lists)
// stay the editor's while writing there, by design (lib/workspace-
// shortcuts.ts editorDigit), and are no conflict.
export function conflictsOf(map: Keymap, action: AnyShortcut, mac: boolean): Conflict[] {
  const found: Conflict[] = [];
  if (isDigitAction(action)) {
    for (const chord of map[action]) {
      const at = platformChord(chord, mac);
      if (!at) continue;
      for (const other of DIGIT_ACTIONS) if (other !== action && usesChord(map, other, at, mac)) found.push({ combo: chord, kind: "action", with: other });
      for (const other of SHORTCUT_ACTIONS)
        if (map[other].some((c) => digitComboChord(c, mac) === at)) found.push({ combo: chord, kind: "action", with: other });
      if (action !== "tabDigits" && browserChord(at, mac)) found.push({ combo: chord, kind: "browser" });
    }
    return found;
  }
  const editor = EDITOR_SHORTCUTS.map((s) => ({ ...s, at: platformCombo(s.combo, mac) }));
  const browser = new Set(BROWSER_RESERVED.map((c) => platformCombo(c, mac)));
  for (const combo of map[action]) {
    const at = platformCombo(combo, mac);
    if (!at) continue;
    // A sequence's first key is what the editor and the browser get.
    const first = at.split(" ")[0];
    for (const other of SHORTCUT_ACTIONS)
      if (other !== action && clashing(map, other, at, mac)) found.push({ combo, kind: "action", with: other });
    const chord = digitComboChord(combo, mac);
    if (chord) for (const other of DIGIT_ACTIONS) if (usesChord(map, other, chord, mac)) found.push({ combo, kind: "action", with: other });
    for (const e of editor) if (e.at === first) found.push({ combo, kind: "editor", with: e.id });
    if (browser.has(first)) found.push({ combo, kind: "browser" });
  }
  return found;
}
export function allConflicts(map: Keymap, mac: boolean): Partial<Record<AnyShortcut, Conflict[]>> {
  const out: Partial<Record<AnyShortcut, Conflict[]>> = {};
  for (const action of ALL_SHORTCUTS) {
    const list = conflictsOf(map, action, mac);
    if (list.length) out[action] = list;
  }
  return out;
}
// The other actions already using a combination (a digit chord with this
// digit included).
export function actionsUsing(map: Keymap, combo: string, mac: boolean, except?: AnyShortcut): AnyShortcut[] {
  const at = platformCombo(combo, mac);
  if (!at) return [];
  const chord = digitComboChord(combo, mac);
  return [
    ...SHORTCUT_ACTIONS.filter((a) => a !== except && clashing(map, a, at, mac)),
    ...(chord ? DIGIT_ACTIONS.filter((a) => a !== except && usesChord(map, a, chord, mac)) : []),
  ];
}
// The other actions already using a digit chord: digit actions, and
// actions with the chord and a digit.
export function chordUsers(map: Keymap, chord: string, mac: boolean, except?: AnyShortcut): AnyShortcut[] {
  const at = platformChord(chord, mac);
  if (!at) return [];
  return [
    ...SHORTCUT_ACTIONS.filter((a) => a !== except && map[a].some((c) => digitComboChord(c, mac) === at)),
    ...DIGIT_ACTIONS.filter((a) => a !== except && usesChord(map, a, at, mac)),
  ];
}
// An action's combinations without what another action takes over: a
// combination (with a digit: also the chord holding it), or a chord (with
// any digit).
export function withoutTaken(map: Keymap, action: AnyShortcut, taken: { combo?: string; chord?: string }, mac: boolean): string[] {
  const combo = taken.combo ? platformCombo(taken.combo, mac) : null,
    comboChord = taken.combo ? digitComboChord(taken.combo, mac) : null,
    chord = taken.chord ? platformChord(taken.chord, mac) : null;
  return map[action].filter((c) => {
    if (isDigitAction(action)) {
      const at = platformChord(c, mac);
      return at !== chord && at !== comboChord;
    }
    return platformCombo(c, mac) !== combo && !(chord && digitComboChord(c, mac) === chord);
  });
}
// What an event holds with a digit key 1 … 9, for recording a digit chord:
// the digit and the chord of its modifiers (Mod for ⌘ on the Mac, Ctrl
// elsewhere) – null without Ctrl, ⌘ or Alt. Null without a digit key.
export function chordFromEvent(e: KeyLike, mac: boolean): { chord: string | null; digit: number } | null {
  const digit = /^Digit([1-9])$/.exec(e.code || "");
  if (!digit) return null;
  const mods = comboText({ mod: mac ? e.metaKey : e.ctrlKey, ctrl: mac && e.ctrlKey, meta: !mac && e.metaKey, alt: e.altKey, shift: e.shiftKey, key: "" });
  return { chord: mods ? normalizeChord(mods) : null, digit: Number(digit[1]) };
}
// Whether an event holds exactly a chord's modifiers, no more and no less.
export function holdsChord(e: Pick<KeyLike, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">, chord: string, mac: boolean): boolean {
  const c = parseCombo(`${chord}+1`);
  if (!c) return false;
  return e.ctrlKey === (c.ctrl || (c.mod && !mac)) && e.metaKey === (c.meta || (c.mod && mac)) && e.altKey === c.alt && e.shiftKey === c.shift;
}

// The first action whose combination the event presses. While typing (in a
// field or the editor) combinations without Ctrl, ⌘ or Alt do not count.
// Sequences need two events: sequenceForEvent.
export function actionForEvent(e: KeyLike, map: Keymap, mac: boolean, typing: boolean): ShortcutAction | null {
  for (const action of SHORTCUT_ACTIONS)
    for (const combo of map[action]) {
      if (typing && (needsModifier(combo) || editsText(combo))) continue;
      if (eventMatches(e, combo, mac)) return action;
    }
  return null;
}

// A sequence waiting for its second key: its first step (platform form)
// and when it was pressed.
export type SequenceState = { first: string; at: number } | null;
// An event with sequences (#967): the action it completes or presses, or
// the sequence it starts (`pending`). A pending sequence ends with any
// other key or after SEQUENCE_TIMEOUT_MS; that key then counts on its own.
// A single combination wins over a sequence starting with the same key.
export function sequenceForEvent(
  e: KeyLike,
  map: Keymap,
  mac: boolean,
  typing: boolean,
  pending: SequenceState,
  now: number,
): { action: ShortcutAction | null; pending: SequenceState } {
  // A modifier on its own (on the way to the second key) changes nothing.
  if (!eventKey(e)) return { action: null, pending };
  const bare = (step: string) => typing && (needsModifier(step) || editsText(step));
  const sequences = SHORTCUT_ACTIONS.flatMap((action) =>
    map[action].flatMap((combo) => {
      const steps = comboSteps(combo);
      const first = steps && steps.length === 2 ? platformCombo(steps[0], mac) : null;
      return steps && first ? [{ action, steps, first }] : [];
    }),
  );
  if (pending && now - pending.at <= SEQUENCE_TIMEOUT_MS)
    for (const s of sequences)
      if (s.first === pending.first && !bare(s.steps[1]) && eventMatches(e, s.steps[1], mac)) return { action: s.action, pending: null };
  const single = actionForEvent(e, map, mac, typing);
  if (single) return { action: single, pending: null };
  for (const s of sequences)
    if (!bare(s.steps[0]) && eventMatches(e, s.steps[0], mac)) return { action: null, pending: { first: s.first, at: now } };
  return { action: null, pending: null };
}

// How a combination reads: "⌘ ⌥ N" on the Mac, "Ctrl + Alt + N" elsewhere;
// a sequence "G then T".
const KEY_LABELS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Enter: "↵",
  Escape: "Esc",
  Backspace: "⌫",
  Plus: "+",
};
// Off the Mac keys are written out, as on the keycaps there.
const PC_KEY_LABELS: Record<string, string> = { Enter: "Enter", Backspace: "Backspace" };
export function formatCombo(text: string, mac: boolean): string {
  const steps = comboSteps(text);
  if (steps && steps.length > 1) return steps.map((step) => formatCombo(step, mac)).join(` ${tr("dann", "then")} `);
  const c = parseCombo(steps?.[0] ?? text);
  if (!c) return text;
  const key = (!mac && PC_KEY_LABELS[c.key]) || KEY_LABELS[c.key] || c.key;
  if (mac)
    return [c.ctrl && "⌃", c.alt && "⌥", c.shift && "⇧", (c.mod || c.meta) && "⌘", key].filter(Boolean).join(" ");
  return [(c.mod || c.ctrl) && "Ctrl", c.meta && "Win", c.alt && "Alt", c.shift && "Shift", key].filter(Boolean).join(" + ");
}

// ---- The keymap in effect in this browser ----

let current: Keymap = DEFAULT_KEYMAP;
const listeners = new Set<() => void>();
export function setKeymapOverrides(overrides?: KeymapOverrides | null) {
  const next = resolveKeymap(overrides);
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  listeners.forEach((listener) => listener());
}
export function setSingleKeys(on: boolean) {
  if (on === singleKeys) return;
  singleKeys = on;
  // A new keymap for useSyncExternalStore, so shown hints follow the switch.
  current = { ...current };
  listeners.forEach((listener) => listener());
}
export function activeKeymap(): Keymap {
  return current;
}
export function subscribeKeymap(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
// The combination to show for an action on this platform: the one the
// system is used to first (⌘[ on the Mac, Alt+← elsewhere), else the first.
export function preferredCombo(action: ShortcutAction, mac = isMacPlatform(), map: Keymap = current): string {
  const combos = map[action].filter((text) => !singleComboOff(text));
  const own = combos.find((text) => {
    const c = parseCombo(text);
    return !!c && (mac ? c.mod || c.meta : c.alt && !c.mod && !c.ctrl);
  });
  const combo = own ?? combos[0];
  return combo ? formatCombo(combo, mac) : "";
}
// For the global handlers: the action of a key event under the active keymap.
export function matchAction(e: KeyLike, typing: boolean, mac = isMacPlatform()): ShortcutAction | null {
  return singleKeyOff(e) ? null : actionForEvent(e, current, mac, typing);
}
// The same with sequences (#967), for the one global handler: it keeps the
// pending first key. A key another handler took (defaultPrevented: a
// whiteboard tool, the timeline's T) neither starts nor ends a sequence.
// `waiting` is the first key, shown while the second is awaited ("G …").
let pendingSequence: SequenceState = null;
export function matchKey(
  e: KeyLike & { defaultPrevented?: boolean },
  typing: boolean,
  now = Date.now(),
  mac = isMacPlatform(),
): { action: ShortcutAction | null; waiting: string | null } {
  if (e.defaultPrevented || singleKeyOff(e)) {
    if (eventKey(e)) pendingSequence = null;
    return { action: matchAction(e, typing, mac), waiting: null };
  }
  const result = sequenceForEvent(e, current, mac, typing, pendingSequence, now);
  const started = !!result.pending && result.pending !== pendingSequence;
  pendingSequence = result.pending;
  return { action: result.action, waiting: started ? formatCombo(result.pending!.first, mac) : null };
}
export function cancelPendingSequence() {
  pendingSequence = null;
}
// The first combination of an action that works, for hints in titles
// ("Lesemodus (⌘ ⌥ E)").
export function shortcutHint(action: ShortcutAction, mac = isMacPlatform()): string {
  const combo = current[action].find((c) => !singleComboOff(c));
  return combo ? formatCombo(combo, mac) : "";
}
