"use client";
// "Termin auslassen": the day of a series to leave out, emptied once it is
// taken over. A day picked in the calendar counts at once; a typed one on
// leaving the field or with Enter, because a date field already reports the
// year 0002 after the first digit of 2027. Days before the series are not
// taken.
import { useRef } from "react";

export function SkipOccurrence({ label, start, disabled, onSkip }: { label: string; start?: string; disabled?: boolean; onSkip: (date: string) => void }) {
  const first = start || "1900-01-01";
  const typed = useRef(false);
  const take = (input: HTMLInputElement) => {
    typed.current = false;
    const date = input.value;
    if (!date || date < first) return;
    input.value = "";
    onSkip(date);
  };
  return (
    <input
      type="date"
      aria-label={label}
      min={first}
      disabled={disabled}
      onPointerDown={() => {
        typed.current = false;
      }}
      onKeyDown={(e) => {
        typed.current = true;
        if (e.key !== "Enter") return;
        e.preventDefault();
        // Says what is wrong with a day before the series.
        if (e.currentTarget.reportValidity()) take(e.currentTarget);
      }}
      onChange={(e) => {
        if (!typed.current) take(e.currentTarget);
      }}
      onBlur={(e) => take(e.currentTarget)}
    />
  );
}
