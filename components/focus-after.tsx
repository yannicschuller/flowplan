"use client";
// Where the focus goes after an action that disables, replaces or removes the
// control it was done with. (Around a dialog: components/dialog-focus.ts.)
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { announce } from "@/lib/announce";
import { FOCUSABLE, opensKeyboard, usable } from "./dialog-focus";
import { useT } from "./i18n";
import { usingKeyboard } from "./input-modality";
import { focusOn, lostFor } from "./keep-focus";

export { focusOn, lostFor, useFocusOnChange } from "./keep-focus";

// Focuses what `find` returns as soon as it is drawn: the next row after one
// was removed, the field of a new row, the other arrow at the end of a list.
// Call it in the handler, or after the await that changes the list – then with
// `from`, what had the focus before the await, or document.body: only if the
// focus was lost. It gives up when the focus went somewhere else in the
// meantime. After a click or tap the page stays where it is, except for a
// field to write in.
const FRAMES = 20;
const WRITTEN = 'textarea, input:not([type="checkbox"], [type="radio"])';
export function focusSoon(find: () => Element | null | undefined, from = document.activeElement) {
  let left = FRAMES;
  const look = () => {
    const el = find();
    if (document.activeElement !== from && !lostFor(el)) return;
    if (el instanceof HTMLElement && usable(el)) {
      if (el !== document.activeElement) focusOn(el, { preventScroll: !usingKeyboard() && !el.isContentEditable && !el.matches(WRITTEN) });
    } else if (left-- > 0) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

// A card whose title is its button (.card-opener): a click on the rest of it
// opens it too, and the button has the focus – closing the record gives it
// back there, as when the whole card was the button.
export function focusOpener(e: ReactMouseEvent<HTMLElement>) {
  const opener = e.currentTarget.querySelector<HTMLElement>(".card-opener");
  if (opener && !opener.contains(e.target as Node)) opener.focus({ preventScroll: true });
}

// After moving an entry with its "up" and "down" buttons (next to each
// other, in this order): the new position is announced, and at the end of the
// list, where the pressed button is disabled, the other one takes the focus.
// `at`: the new index. Call it when the move is done, also after an await: who
// went on to something else in the meantime stays there.
export function useAfterMove() {
  const t = useT();
  return (pressed: Element, name: string, at: number, count: number) => {
    const other = at === 0 ? pressed.nextElementSibling : at === count - 1 ? pressed.previousElementSibling : null;
    if (other) focusSoon(() => other, pressed);
    announce(t(`„${name}“ ist jetzt an Position ${at + 1} von ${count}.`, `“${name}” is now at position ${at + 1} of ${count}.`), pressed);
  };
}

// The first field (or, without one, the first control) in `root`.
export function firstField(root: Element | null | undefined): HTMLElement | null {
  const all = [...(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter(usable);
  return all.find((el) => el.isContentEditable || el.matches("input, select, textarea")) ?? all[0] ?? null;
}

// The field of the row that is added at the end, for what one writes next; a
// text it starts with is selected. Call it in the handler of "Add"; `rows`:
// the rows (or their fields).
export function focusAdded(rows: () => ArrayLike<Element> | undefined) {
  const before = rows()?.length ?? 0;
  focusSoon(() => {
    const now = rows();
    if (!now || now.length <= before) return null;
    const row = now[now.length - 1];
    const field = firstField(row) ?? row;
    if (field instanceof HTMLInputElement) field.select();
    return field;
  });
}

// The next row (the last one at the end) when a row goes, however long the
// command takes. `rows`: what to focus in each row, in order. Call the
// returned function with the row in the handler that removes it.
export function useNextRow(rows: () => ArrayLike<Element> | undefined) {
  const leaving = useRef<{ row: Element; at: number } | null>(null);
  useEffect(() => {
    const gone = leaving.current;
    if (!gone || gone.row.isConnected) return;
    leaving.current = null;
    focusSoon(() => {
      const now = rows();
      return now?.[Math.min(gone.at, now.length - 1)];
    }, document.body);
  });
  return (row: Element | null | undefined) => {
    if (row) leaving.current = { row, at: Math.max(0, Array.from(rows() ?? []).findIndex((el) => row.contains(el))) };
  };
}

// Says a phase ("Recording", "Uploading …") once whenever it changes, not on
// the first render; "" says nothing. No clock, percentage or word count in it.
export function useAnnounced(text: string, near?: RefObject<Element | null>) {
  const said = useRef(text);
  useEffect(() => {
    if (said.current === text) return;
    said.current = text;
    if (text) announce(text, near?.current);
  }, [text, near]);
}

// A button, or the one drawn in its place: the same name, and as many of that
// name before it.
function sameControl(el: Element | null) {
  if (!el || el === document.body) return null;
  const name = (of: Element) => of.getAttribute("aria-label") || of.textContent;
  const all = () => [...document.querySelectorAll(el.tagName)].filter((other) => name(other) === name(el));
  const at = all().indexOf(el);
  return () => (el.isConnected ? el : (all()[at] ?? null));
}

// The aria-live of a list that fills up by itself (messages): off until it is
// filled (`ready`: loaded, no older page on its way) and a moment longer, so
// that only what arrives afterwards is read out, not the whole history.
export function useLiveWhen(ready: boolean): "polite" | "off" {
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!ready) return setLive(false);
    const timer = setTimeout(() => setLive(true), 500);
    return () => clearTimeout(timer);
  }, [ready]);
  return ready && live ? "polite" : "off";
}

// A form that opens inside the page in place of its button: the first field
// takes the focus, and the button has it again when the form closes. `open`:
// true, or the id of what is edited. The button is found again by itself,
// also when it was drawn anew or is one of a row's; `opener` and `back` (gets
// what was open) name the one that stands there when it is gone for good.
export function useInlineForm<F extends HTMLElement = HTMLDivElement, B extends HTMLElement = HTMLButtonElement>(open: unknown, back?: (was: unknown) => Element | null | undefined) {
  const form = useRef<F>(null);
  const opener = useRef<B>(null);
  const was = useRef(open);
  const find = useRef(back);
  find.current = back;
  // While drawing: the effect runs when the button is gone already.
  const pressed = useRef<(() => Element | null) | null>(null);
  if (open && !was.current) pressed.current = sameControl(document.activeElement);
  useEffect(() => {
    if (Object.is(was.current, open)) return;
    const before = was.current;
    was.current = open;
    if (!open) focusSoon(() => [pressed.current?.(), opener.current, find.current?.(before)].find((el) => el instanceof HTMLElement && usable(el) && !opensKeyboard(el)), document.body);
    // A field with autoFocus was quicker.
    else if (!form.current?.contains(document.activeElement)) focusSoon(() => firstField(form.current));
  }, [open]);
  return { form, opener };
}
