// How the parts around a text document act on it.
import type { DocView } from "./core";

export type Run = <T>(act: (view: DocView) => T, focus?: boolean) => void;

// After a dialog; not on a phone, where it would bring up the keyboard.
export const backToText = (view: DocView) => (event: Event) => {
  event.preventDefault();
  if (!window.matchMedia("(pointer: coarse)").matches) view.core().view.focus();
};
