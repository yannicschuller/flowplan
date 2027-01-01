// Keyboard for a row of buttons of which one is chosen: role="radiogroup"
// with role="radio" buttons, or role="tablist" with role="tab" buttons. The
// row is one Tab stop (tabStop), the arrow keys, Home and End move in it:
//
//   <div role="radiogroup" aria-label="…" onKeyDown={choiceKeys}>
//     {options.map((o, i) => (
//       <button role="radio" aria-checked={o.id === value} tabIndex={tabStop(i, options.findIndex((x) => x.id === value))} …>
//
// - choiceKeys chooses while moving, as native radio buttons do.
// - focusKeys only moves the focus, Enter or Space chooses: where choosing
//   saves, sends, closes the popover or loads something costly, and where
//   what it shows takes the focus itself (autoFocus). It holds back native
//   radio buttons too, which choose on every arrow key (Enter is up to them).
// - gridKeys moves the same way in a grid of buttons (icons, pictures).
//
// The keys they handle don't reach the surface around them (whiteboard,
// notebook). A surface that listens on the window in the capture phase hears
// them first and has to ask ownChoiceKey.
import type { KeyboardEvent } from "react";
import { columnsFromTops, nextGridIndex, nextMenuIndex } from "@/lib/menu-keys";

const CHOICES = "[role='radio'], [role='tab'], input[type='radio']";
const GROUPS = "[role='radiogroup'], [role='tablist']";

// tabIndex of the option at `index`: the chosen one is the Tab stop, and the
// first while none is chosen (chosen = -1).
export const tabStop = (index: number, chosen: number) => (index === Math.max(0, chosen) ? 0 : -1);

function move(event: KeyboardEvent<HTMLElement>, selector: string, next: (key: string, at: number, items: HTMLElement[]) => number | null, choose: boolean) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const row = event.currentTarget;
  // A panel that hangs inside the row has groups of its own (the ink tools).
  const own = (item: HTMLElement) => {
    const group = item.closest(GROUPS);
    return !group || group === row || !row.contains(group);
  };
  const items = [...row.querySelectorAll<HTMLElement>(selector)].filter((item) => !item.matches(":disabled") && own(item));
  const at = items.indexOf(row.ownerDocument.activeElement as HTMLElement);
  if (at < 0) return;
  // Tab leaves the row, also from an option that has the focus but is not
  // chosen: for this key press the focused one is the only Tab stop.
  if (event.key === "Tab") {
    const before = items.map((item) => item.getAttribute("tabindex"));
    items.forEach((item, i) => (item.tabIndex = i === at ? 0 : -1));
    // Back as soon as the focus leaves: a quick Shift+Tab already looks for the
    // chosen one. The timer is for a Tab that leads nowhere.
    const restore = () => {
      clearTimeout(timer);
      row.removeEventListener("focusout", restore);
      items.forEach((item, i) => (before[i] === null ? item.removeAttribute("tabindex") : item.setAttribute("tabindex", before[i])));
    };
    const timer = setTimeout(restore);
    row.addEventListener("focusout", restore);
    return;
  }
  // Right-to-left languages: Left is the next one.
  const swap = getComputedStyle(row).direction === "rtl" ? { ArrowLeft: "ArrowRight", ArrowRight: "ArrowLeft" }[event.key] : undefined;
  const to = next(swap ?? event.key, at, items);
  if (to === null) return;
  event.preventDefault();
  event.stopPropagation();
  items[to].focus();
  // Not a second time: a click on the chosen star or tag clears it.
  if (choose && to !== at && items[to].getAttribute("aria-checked") !== "true" && items[to].getAttribute("aria-selected") !== "true") items[to].click();
}

const inRow = (key: string, at: number, items: HTMLElement[]) => nextMenuIndex(key, at, items.length, "both");
export const choiceKeys = (event: KeyboardEvent<HTMLElement>) => move(event, CHOICES, inRow, true);
export const focusKeys = (event: KeyboardEvent<HTMLElement>) => move(event, CHOICES, inRow, false);
export const gridKeys = (event: KeyboardEvent<HTMLElement>) =>
  move(event, "button", (key, at, items) => nextGridIndex(key, at, items.length, columnsFromTops(items.map((item) => item.offsetTop))), false);

// What has the focus from a press of the mouse or a finger. Noted when it
// gets the focus: once a key goes down, browsers count every focused element
// as :focus-visible, before any listener hears the key.
let pressed: EventTarget | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("focusin", (event) => (pressed = (event.target as Element).matches?.(":focus-visible") ? null : event.target), true);
  // Pressed while it had the focus already.
  window.addEventListener(
    "pointerdown",
    (event) => {
      const focused = document.activeElement;
      if (focused && focused !== document.body && focused.contains(event.target as Node)) pressed = focused;
    },
    true,
  );
}

// Whether the key goes to something that has the focus only because it was
// clicked: a surface that listens on the window takes such a key for itself.
export const afterPress = (event: globalThis.KeyboardEvent) => !!event.target && event.target === pressed;

// Hands the focus on from a button that is switched off: one that was only
// clicked passes that on as well, also when the last press was a key.
export function passFocus(from: HTMLElement, to: HTMLElement) {
  const clicked = from === pressed;
  to.focus({ preventScroll: true });
  if (clicked) pressed = to;
}

// Whether a key pressed on the window belongs to the option that has the
// keyboard's focus (not to one just clicked: after choosing the laser with
// the mouse the arrow keys still turn the sheet).
export function ownChoiceKey(event: globalThis.KeyboardEvent) {
  if (!["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End", "Enter", " "].includes(event.key)) return false;
  return !afterPress(event) && !!(event.target as Element | null)?.closest?.(CHOICES);
}
