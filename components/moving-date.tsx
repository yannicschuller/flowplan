"use client";
// What a date is compared with (#1863): a fixed date (the field given as
// `children`) or a moving value such as today or the start of the week
// (lib/moving-dates.ts). One control for the filters of a view, automation
// rules and the conditions of workflows, read as a sentence: "Due · before ·
// Today minus N days · 7".
import { useState, type ReactNode } from "react";
import { useT } from "./i18n";
import { Select } from "./select";
import { isMovingDate, MAX_MOVING_DAYS, movingOffset, withMovingOffset } from "@/lib/moving-dates";

export function MovingDate({
  label,
  value,
  disabled,
  fixed,
  onChange,
  children,
}: {
  // The name of the compared value ("Filter value").
  label: string;
  value: string;
  disabled?: boolean;
  // What a fixed value is called here (workflows: a date or placeholder).
  fixed?: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const t = useT();
  const offset = movingOffset(value);
  // While the number is typed ("", "0"): only a valid one is passed on.
  const [draft, setDraft] = useState<string | null>(null);
  const names: [string, string][] = [
    ["", fixed ?? t("Festes Datum", "Fixed date")],
    ["@today", t("Heute", "Today")],
    ["@yesterday", t("Gestern", "Yesterday")],
    ["@tomorrow", t("Morgen", "Tomorrow")],
    ["-", t("Heute minus N Tage", "Today minus N days")],
    ["+", t("Heute plus N Tage", "Today plus N days")],
    ["@week_start", t("Anfang der Woche", "Start of the week")],
    ["@week_end", t("Ende der Woche", "End of the week")],
    ["@month_start", t("Anfang des Monats", "Start of the month")],
    ["@month_end", t("Ende des Monats", "End of the month")],
    ["@year_start", t("Anfang des Jahres", "Start of the year")],
    ["@year_end", t("Ende des Jahres", "End of the year")],
  ];
  return (
    <span className="moving-date">
      <Select
        aria-label={t(`${label}: fest oder beweglich`, `${label}: fixed or moving`)}
        value={offset !== null ? (offset < 0 ? "-" : "+") : isMovingDate(value) ? value : ""}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(null);
          onChange(next === "-" || next === "+" ? withMovingOffset((next === "-" ? -1 : 1) * Math.abs(offset ?? 7)) : next);
        }}
      >
        {names.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </Select>
      {offset !== null ? (
        <input
          type="number"
          aria-label={`${label}: ${t("Anzahl Tage", "Number of days")}`}
          min={1}
          max={MAX_MOVING_DAYS}
          step={1}
          required
          disabled={disabled}
          value={draft ?? String(Math.abs(offset))}
          onChange={(e) => {
            setDraft(e.target.value);
            const days = Number(e.target.value);
            if (Number.isInteger(days) && days >= 1 && days <= MAX_MOVING_DAYS) onChange(withMovingOffset(offset < 0 ? -days : days));
          }}
          onBlur={() => setDraft(null)}
        />
      ) : isMovingDate(value) ? null : (
        children
      )}
    </span>
  );
}
