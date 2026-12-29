"use client";
// A number of a number property typed as text (#1411): a decimal comma
// counts whatever the browser's language ("25000,50" is 25000.5; a number
// input in English dropped the comma). What cannot be read is marked
// invalid and not passed on. Rules: lib/number-input.ts.
import { useEffect, useId, useMemo, useRef, useState, type ComponentProps } from "react";
import { LANGUAGES } from "@/lib/i18n";
import { decimalSeparator, numberDraft, parseNumberInput, type DecimalSeparator } from "@/lib/number-input";
import { useLocale, useT } from "./i18n";

export function useDecimalSeparator(): DecimalSeparator {
  const locale = useLocale();
  return useMemo(() => decimalSeparator(LANGUAGES[locale]?.tag), [locale]);
}

export function useNotANumber() {
  const t = useT();
  return t("Keine Zahl – zum Beispiel 1234,5 oder 1234.5", "Not a number – for example 1234.5 or 1234,5");
}

// A stored value as a number: numbers, numeric text (filter values are
// text), anything else is empty.
const asNumber = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

export function NumberTextInput({
  value,
  onValue,
  onUnreadable,
  explain = false,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange" | "type" | "defaultValue"> & {
  value: unknown;
  // A number, or null for an empty input; never called for unreadable text.
  onValue: (value: number | null) => void;
  // That text, where the form itself refuses it (surveys).
  onUnreadable?: (text: string) => void;
  // Says below the field what is wrong, where no form does (filters).
  explain?: boolean;
}) {
  const decimal = useDecimalSeparator();
  const message = useNotANumber();
  const number = asNumber(value);
  const [draft, setDraft] = useState(() => numberDraft(number, decimal));
  const input = useRef<HTMLInputElement>(null);
  // A new value from outside replaces the draft, unless the draft already
  // says it ("1,50" stays as typed).
  useEffect(() => {
    setDraft((d) => (parseNumberInput(d, decimal) === number && (d.trim() !== "" || number === null) ? d : numberDraft(number, decimal)));
  }, [number, decimal]);
  const invalid = draft.trim() !== "" && parseNumberInput(draft, decimal) === null;
  useEffect(() => {
    input.current?.setCustomValidity(invalid ? message : "");
  }, [invalid, message]);
  const hint = useId();
  const field = (
    <input
      {...props}
      ref={input}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      aria-invalid={invalid || undefined}
      aria-describedby={explain && invalid ? hint : props["aria-describedby"]}
      title={invalid ? message : props.title}
      value={draft}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        if (!text.trim()) return onValue(null);
        const n = parseNumberInput(text, decimal);
        if (n !== null) onValue(n);
        else onUnreadable?.(text);
      }}
    />
  );
  if (!explain) return field;
  return (
    <>
      {field}
      {invalid && (
        <small id={hint} className="field-error" role="alert">
          {message}
        </small>
      )}
    </>
  );
}
