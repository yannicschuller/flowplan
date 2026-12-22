"use client";
// A number of a number property typed as text (#1411): a decimal comma
// counts whatever the browser's language ("25000,50" is 25000.5; a number
// input in English dropped the comma). What cannot be read is marked
// invalid and not passed on. Rules: modules/database-model/number-input.ts.
import { useMemo, useRef, useState, type ComponentProps } from "react";
import { LANGUAGES } from "@/modules/i18n/i18n";
import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import { decimalSeparator, numberDraft, parseNumberInput, type DecimalSeparator } from "@/modules/database-model/number-input";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import type { Row } from "@/modules/shared/types";
import { useLayoutSync } from "@/modules/ui/ui/effects";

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
const asNumber = (value: Row["cells"][string]): number | null => {
  if (isCellNumber(value)) return Number.isFinite(value) ? value : null;
  if (isCellText(value) && value.trim()) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

export function NumberTextInput({
  value,
  onValue,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange" | "type" | "defaultValue"> & {
  value: Row["cells"][string];
  // A number, or null for an empty input; never called for unreadable text.
  onValue: (value: number | null) => void;
}) {
  const decimal = useDecimalSeparator();
  const message = useNotANumber();
  const number = asNumber(value);
  const [draft, setDraft] = useState(() => numberDraft(number, decimal));
  const input = useRef<HTMLInputElement>(null);
  // A new value from outside replaces the draft, unless the draft already
  // says it ("1,50" stays as typed).
  const [seen, setSeen] = useState({ number, decimal });
  if (seen.number !== number || seen.decimal !== decimal) {
    setSeen({ number, decimal });
    const says = parseNumberInput(draft, decimal) === number && (draft.trim() !== "" || number === null);
    if (!says) setDraft(numberDraft(number, decimal));
  }
  const invalid = draft.trim() !== "" && parseNumberInput(draft, decimal) === null;
  useLayoutSync(() => {
    input.current?.setCustomValidity(invalid ? message : "");
  }, [invalid, message]);
  return (
    <input
      {...props}
      ref={input}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      aria-invalid={invalid || undefined}
      title={invalid ? message : props.title}
      value={draft}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        if (!text.trim()) return onValue(null);
        const n = parseNumberInput(text, decimal);
        if (n !== null) onValue(n);
      }}
    />
  );
}
