// The call's keyboard shortcuts (calls package, B1), pure (tests/
// calls-shortcuts.test.ts); the call screen listens (modules/calls/ui/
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
// (modules/ui/keymap.ts) wins: the call leaves it alone.
import { z } from "zod";
import { eventKey, type KeyLike } from "@/modules/ui/keymap";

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
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (key === "Space" && !e.shiftKey && !ctx.typing && !ctx.control) return "talk";
  if (key === "F" && !e.shiftKey && ctx.full && !ctx.typing && !e.repeat) return "fullscreen";
  return null;
}

const callable = z.function();
function hasClosest(target: EventTarget | null): target is EventTarget & Pick<Element, "closest"> {
  if (!target || !(z.util.isObject(target) || Array.isArray(target) || callable.safeParse(target).success)) return false;
  return "closest" in target && callable.safeParse(target.closest).success;
}

// Where focus is, as the call's shortcuts need it.
export function focusContext(target: EventTarget | null) {
  if (!hasClosest(target)) return { typing: false, control: false };
  const typing = ("isContentEditable" in target && !!target.isContentEditable) || !!target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
  const control = !typing && !!target.closest("button, a[href], summary, [role='button'], [role='menuitem'], [role='tab'], [role='checkbox'], [role='switch'], [role='option']");
  return { typing, control };
}
