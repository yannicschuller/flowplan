"use client";
// Every number field that hands a number on (minutes, limits, counts). While
// it is edited it shows exactly what was typed, also nothing or a number
// that is still too small; leaving the field, Enter and a panel that closes
// under it (Escape unmounts without a blur, #131) take the value over, whole
// and within min…max. Left empty it goes back to the value it had, or to
// "not set" with `empty`. A value that changed elsewhere shows while nobody
// types here. Rules: lib/number-field.ts; the cells of number properties are
// text inputs (number-text-input.tsx).
import { useEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { fitsRange, settledNumber, typedNumber, type NumberRange } from "@/lib/number-field";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "defaultValue" | "onChange" | "onInput" | "min" | "max"> &
  NumberRange & {
    value: number | null | undefined;
    // What an empty field becomes, instead of the value it had.
    fallback?: number;
    // Also hands on what is within the range while typing: for a draft
    // whose save button, preview or "discard?" waits for the change.
    live?: boolean;
  } & (
    | { empty: boolean; onValue: (value: number | null) => void }
    | { empty?: false; onValue: (value: number) => void }
  );

// `before`: the value an abandoned entry goes back to; `sent`: what the
// field handed on while typing; `done`: taken over, shown until the new
// value arrives (a setting is stored on the server first).
type Draft = { text: string; before: number | null; sent?: number | null; done?: boolean };
const shown = (value: number | null) => (value === null ? "" : String(value));

export function NumberInput({ value, min, max, whole = true, empty = false, fallback, live = false, onValue, onBlur, onKeyDown, ...props }: Props) {
  // Not NaN either: it never equals itself and would render without end.
  const stored = Number.isFinite(value) ? value! : null;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [seen, setSeen] = useState(stored);
  if (stored !== seen) {
    setSeen(stored);
    if (draft?.done) setDraft(null);
    else if (draft && stored !== draft.sent) setDraft({ ...draft, before: stored });
  }
  const range = { min, max, whole };
  const hand = onValue as (value: number | null) => void;
  const commit = () => {
    if (!draft || draft.done) return;
    const next = settledNumber(draft.text, draft.before, fallback ?? (empty ? null : draft.before), range);
    if (next === stored || next === draft.sent || (next === null && !empty)) return setDraft(null);
    setDraft({ ...draft, text: shown(next), done: true });
    hand(next);
  };
  const latest = useRef(commit);
  useEffect(() => {
    latest.current = commit;
  });
  useEffect(() => () => latest.current(), []);
  // A text the browser cannot read ("-") counts as no entry and goes.
  const leave = (input: HTMLInputElement) => {
    if (input.validity.badInput) input.value = "";
    commit();
  };
  return (
    <input
      // The digits of a phone's numeric keyboard come without a minus.
      inputMode={whole && min !== undefined && min >= 0 ? "numeric" : undefined}
      {...props}
      type="number"
      min={min}
      max={max}
      value={draft?.text ?? shown(stored)}
      onChange={(e) => {
        const text = e.target.value;
        const next: Draft = draft && !draft.done ? { ...draft, text } : { text, before: stored };
        if (live) {
          const n = typedNumber(text);
          if (n === null ? empty && !text && !e.target.validity.badInput : fitsRange(n, range)) {
            next.sent = n;
            if (n !== stored) hand(n);
          }
        }
        setDraft(next);
      }}
      onBlur={(e) => {
        leave(e.currentTarget);
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        // Enter also submits the form around it, with this value.
        if (e.key === "Enter" && !e.nativeEvent.isComposing) leave(e.currentTarget);
        onKeyDown?.(e);
      }}
    />
  );
}
