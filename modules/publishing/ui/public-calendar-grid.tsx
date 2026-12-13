"use client";
import { useHydrated } from "@tanstack/react-router";
import { checkShareResponse, publishingError, usePublishingAction } from "./publishing-action";
import { useT } from "@/modules/i18n/ui/i18n";
import { z } from "zod";
import type { Row } from "@/modules/shared/types";
import { useState, type CSSProperties } from "react";
import { ArrowsLeftRight } from "@phosphor-icons/react";

export type PublicCalendarEntry = {
  rowId: string;
  title: string;
  href: string;
  start: string;
  end: string;
  occurrence: boolean;
};
const shift = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
// The visitor's own day (YYYY-MM-DD), in their time zone.
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const between = (a: string, b: string) =>
  Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000,
  );

// Month grid of a published calendar. Edit links move entries by drag and
// drop or with a date field; times of day and durations are kept.
export function PublicCalendarGrid({
  days,
  month,
  labels,
  weekends,
  entries,
  editable,
  token,
  pageId,
  startField,
  endField,
}: {
  days: string[];
  month: string;
  labels: string[];
  weekends: boolean;
  entries: PublicCalendarEntry[];
  editable: boolean;
  token: string;
  pageId: string;
  startField: string;
  endField?: string;
}) {
  const t = useT();
  const hydrated = useHydrated();
  const { busy, begin, finish, cancel } = usePublishingAction(JSON.stringify([pageId, token, editable]));
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState(""),
    [over, setOver] = useState<string | null>(null),
    [movingId, setMoving] = useState<string | null>(null);
  // Today is marked once in the browser (#740): the server does not know
  // the visitor's time zone, and the marker must not differ on hydration.
  const [localDay] = useState(localToday);
  const today = hydrated ? localDay : "";
  const moving = entries.find((entry) => entry.rowId === movingId && !entry.occurrence);
  const gridStyle: CSSProperties & { "--calendar-weekdays": number } = { "--calendar-weekdays": weekends ? 7 : 5 };
  async function move(entry: PublicCalendarEntry, day: string) {
    if (!editable || entry.occurrence || day === entry.start) return;
    const signal = begin();
    if (!signal) return;
    setError("");
    try {
      const query = new URLSearchParams({ pageId, rowId: entry.rowId });
      const current = await fetch(`/api/share/${token}?${query}`, {
        cache: "no-store", signal,
      });
      const data = await current.json();
      if (signal.aborted) return;
      checkShareResponse(current, data);
      const offset = between(entry.start, day);
      const keep = (value: Row["cells"][string]) => {
        const date = z.string().regex(/^\d{4}-\d{2}-\d{2}/).safeParse(value);
        return date.success ? shift(date.data.slice(0, 10), offset) + date.data.slice(10) : value;
      };
      const cells: Row["cells"] = {
        [startField]: keep(data.cells[startField]),
      };
      if (endField && data.cells[endField])
        cells[endField] = keep(data.cells[endField]);
      setWriting(true);
      const response = await fetch(`/api/share/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "cells",
          pageId,
          rowId: entry.rowId,
          version: data.version,
          cells,
        }),
      });
      const result = await response.json();
      if (signal.aborted) return;
      checkShareResponse(response, result);
      setMoving(null);
      location.reload();
    } catch (e) {
      if (!signal.aborted) setError(publishingError(e, token));
    } finally {
      if (!signal.aborted) setWriting(false);
      finish(signal);
    }
  }
  return (
    <>
      <div
        className="public-calendar-grid"
        style={gridStyle}
      >
        {labels.map((d) => (
          <div key={d} className="public-calendar-weekday [font-size:var(--text-sm)] text-secondary-text text-center">
            {d}
          </div>
        ))}
        {days.map((day) => (
          <div
            key={day}
            className={`public-calendar-day flex flex-col gap-fixed-2${day.startsWith(month) ? "" : " outside"}${over === day ? " drop" : ""}${day === today ? " calendar-today" : ""}`}
            data-day={day}
            aria-current={day === today ? "date" : undefined}
            onDragOver={(e) => {
              if (!editable || busy) return;
              e.preventDefault();
              setOver(day);
            }}
            onDragLeave={() => setOver((d) => (d === day ? null : d))}
            onDrop={async (e) => {
              e.preventDefault();
              setOver(null);
              const entry = entries.find(
                (x) =>
                  x.rowId === e.dataTransfer.getData("text/x-flowplan-row") &&
                  !x.occurrence,
              );
              if (entry) await move(entry, day);
            }}
          >
            <span className="public-calendar-date [font-size:var(--text-sm)]">{Number(day.slice(8))}</span>
            {entries
              .filter((e) => e.start <= day && e.end >= day)
              .map((e) => (
                <span
                  key={`${e.rowId}:${e.start}`}
                  className="public-calendar-item flex items-center gap-fixed-2 min-w-[0]"
                >
                  <a
                    className={`public-calendar-entry p-[theme(--spacing-fixed-1)_theme(--spacing-fixed-4)] [text-decoration:none] overflow-hidden text-ellipsis whitespace-nowrap${e.occurrence ? " occurrence" : ""}`}
                    href={e.href}
                    draggable={hydrated && editable && !e.occurrence && !busy}
                    onDragStart={(event) =>
                      event.dataTransfer.setData("text/x-flowplan-row", e.rowId)
                    }
                  >
                    {e.title}
                  </a>
                  {editable && !e.occurrence && day === e.start && (
                    <button
                      type="button"
                      className="public-calendar-move place-items-center"
                      aria-label={t(`${e.title} verschieben`, `Move ${e.title}`)}
                      title={t("Verschieben", "Move")}
                      disabled={!hydrated || busy}
                      onClick={() => setMoving(e.rowId)}
                    >
                      <ArrowsLeftRight size={14} aria-hidden="true" />
                    </button>
                  )}
                </span>
              ))}
          </div>
        ))}
      </div>
      {editable && moving && (
        <form
          key={moving.rowId}
          className="public-calendar-dialog flex flex-wrap [align-items:end] gap-fixed-8 mt-fixed-10 p-fixed-10"
          role="dialog"
          aria-label={t(`${moving.title} verschieben`, `Move ${moving.title}`)}
          onSubmit={async (e) => {
            e.preventDefault();
            const value = new FormData(e.currentTarget).get("day");
            if (value && !(value instanceof File)) await move(moving, value);
          }}
        >
          <label>
            {t("Neuer Beginn", "New start")}
            <input
              type="date"
              disabled={busy}
              name="day"
              defaultValue={moving.start}
              required
            />
          </label>
          <button className="button primary" disabled={busy}>
            {t("Verschieben", "Move")}
          </button>
          <button
            type="button"
            className="button"
            disabled={busy && writing}
            onClick={() => {
              cancel();
              setMoving(null);
            }}
          >
            {t("Abbrechen", "Cancel")}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </>
  );
}
