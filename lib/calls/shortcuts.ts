// The call's keyboard shortcuts (calls package, B1), pure (tests/
// calls-shortcuts.test.ts); the call screen listens (components/calls/
// call-keys.ts):
//   ⌘/Ctrl + D        microphone on or off – everywhere, unless something
//                     focused took the key first (the workflow canvas
//                     duplicates its node with it);
//   ⌘/Ctrl + E        camera on or off – not while writing: in the editor
//                     and in fields ⌘/Ctrl + E stays inline code;
//   Space (held)      push to talk while muted – not while writing, not on
//                     a focused button or link (Space presses it), not when
//                     something else took it (the whiteboard pans with it);
//   F                 the call's full view in the browser's full screen
//                     (only while the full view shows);
//   Esc               out of the full view (lib: the call screen).
// A global shortcut the person set to the same combination
// (lib/keymap.ts) wins: the call leaves it alone.
import { eventKey, singleKeyOff, type KeyLike } from "../keymap";

export type CallKeyAction = "mic" | "cam" | "talk" | "fullscreen";
export type CallKeyContext = {
  mac: boolean;
  // Focus is in a field or the editor (contenteditable).
  typing: boolean;
  // Focus is on a button, link or another control Space would press.
  control: boolean;
  // The call's full view shows.
  full: boolean;
};
export const CALL_SHORTCUTS = {
  mic: "Mod+D",
  cam: "Mod+E",
  talk: "Space",
  fullscreen: "F",
} as const;

export function callKeyAction(e: KeyLike & { repeat?: boolean }, ctx: CallKeyContext): CallKeyAction | null {
  const key = eventKey(e);
  if (!key) return null;
  const mod = ctx.mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (mod && !e.altKey && !e.shiftKey) {
    if (key === "D") return "mic";
    if (key === "E" && !ctx.typing) return "cam";
    return null;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || singleKeyOff(e)) return null;
  if (key === "Space" && !e.shiftKey && !ctx.typing && !ctx.control) return "talk";
  if (key === "F" && !e.shiftKey && ctx.full && !ctx.typing && !e.repeat) return "fullscreen";
  return null;
}

// Where focus is, as the call's shortcuts need it.
export function focusContext(target: EventTarget | null): {
  typing: boolean;
  control: boolean;
} {
  const el = target as (Element & { isContentEditable?: boolean }) | null;
  if (!el || typeof el.closest !== "function") return { typing: false, control: false };
  const typing = !!el.isContentEditable || !!el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
  const control = !typing && !!el.closest("button, a[href], summary, [role='button'], [role='menuitem'], [role='tab'], [role='checkbox'], [role='switch'], [role='option']");
  return { typing, control };
}
