"use client";
// Closes the on-screen keyboard: ending the input does (#120).
//
// iOS can keep the keyboard up although no text field has the focus any
// more, for example with a picture or a diagram selected in a document
// (#2133). Nothing is left to end then, and the button did nothing. So a
// field that asks for no keyboard (inputmode="none") takes the focus for a
// moment and gives it up: iOS closes the keyboard with it.
import { remeasureKeyboard, softKeyboardIsOpen, typing } from "./mobile-tab-bar";

// Once the closing keyboard has left the screen and was measured.
const AGAIN_MS = 700;

function handOver() {
  const field = document.createElement("input");
  field.type = "text";
  field.inputMode = "none";
  field.tabIndex = -1;
  field.setAttribute("aria-hidden", "true");
  field.dataset.closeKeyboard = "";
  // 16 px: iOS zooms into smaller fields.
  Object.assign(field.style, { position: "fixed", top: "0", left: "0", width: "1px", height: "1px", opacity: "0", fontSize: "16px", pointerEvents: "none" });
  document.body.append(field);
  field.focus({ preventScroll: true });
  field.blur();
  field.remove();
}

export function closeKeyboard() {
  const active = document.activeElement as HTMLElement | null;
  // With a picture or a diagram selected the focus can still be in the
  // document, but there is no caret whose end would close the keyboard.
  const caret = typing() && !active?.querySelector(".ProseMirror-selectednode");
  // Safari keeps the caret blinking otherwise.
  if (active?.closest("[contenteditable]")) window.getSelection()?.removeAllRanges();
  active?.blur();
  if (!caret) return handOver();
  setTimeout(() => {
    remeasureKeyboard();
    if (softKeyboardIsOpen() && !typing()) handOver();
  }, AGAIN_MS);
}
