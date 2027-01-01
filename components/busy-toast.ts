"use client";
// Work that goes on after its menu or dialog has closed ("Duplicating …"):
// said with a spinner, but only once it takes a moment, and taken away when
// it is done. An error says itself, over the spinner.
import { dismissToast, showToast, updateToast, type ToastInput } from "./toast";

const AFTER_MS = 400;

// `update` changes the message while the work runs (how far it is, a button),
// `end` takes it away.
export function busyToast(text: string) {
  let shown: number | undefined;
  let toast: ToastInput = { text, tone: "busy" };
  const timer = setTimeout(() => {
    shown = showToast(toast);
  }, AFTER_MS);
  return {
    update(change: Partial<ToastInput>) {
      toast = { ...toast, ...change };
      if (shown !== undefined) updateToast(shown, change);
    },
    end() {
      clearTimeout(timer);
      if (shown !== undefined) dismissToast(shown);
    },
  };
}
