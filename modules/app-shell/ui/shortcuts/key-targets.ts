import { isUndoSink } from "@/modules/ui/system-undo";
// Typing there: "?" is a character, not the shortcut overlay.
// (The whiteboard's field for the system undo gestures is no text, #1465.)
export const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  !isUndoSink(el) &&
  (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
// Menus and lists take letters for themselves (type to find an entry):
// bare keys there are no shortcut either (the "G" of "G, then T", #967).
export const inKeyWidget = (el: EventTarget | null) =>
  el instanceof Element && !!el.closest('[role="menu"],[role="menubar"],[role="listbox"],[role="combobox"],[role="grid"]');
