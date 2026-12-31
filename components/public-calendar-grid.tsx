"use client";
import { serverMessage } from "@/lib/server-message";
import { useT } from "./i18n";
import { Fragment, useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowsLeftRight } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { announce } from "@/lib/announce";
import { focusSoon } from "./focus-after";
import { Modal } from "./ui";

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
  weeks,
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
  // The week numbers of the rows, where the view shows them (#1904).
  weeks?: number[];
  entries: PublicCalendarEntry[];
  editable: boolean;
  token: string;
  pageId: string;
  startField: string;
  endField?: string;
}) {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [over, setOver] = useState<string | null>(null),
    [moving, setMoving] = useState<PublicCalendarEntry | null>(null),
    // Today is marked once in the browser (#740): the server does not know
    // the visitor's time zone, and the marker must not differ on hydration.
    [today, setToday] = useState("");
  useEffect(() => setToday(localToday()), []);
  // The moved entry is drawn anew on its day: its button has the focus again.
  const moved = useRef<string | null>(null);
  // Closing, the dialog keeps its words.
  const last = useRef(moving);
  if (moving) last.current = moving;
  const shown = last.current;
  useEffect(() => {
    if (!moved.current) return;
    const button = `[data-move-row="${CSS.escape(moved.current)}"]`;
    moved.current = null;
    // The dialog may still be closing, with the focus in it.
    focusSoon(() => document.querySelector(button), document.activeElement?.closest('[role="dialog"][data-state="closed"]') ? document.activeElement : document.body);
  }, [entries]);
  async function move(entry: PublicCalendarEntry, day: string) {
    if (entry.occurrence || day === entry.start) return setMoving(null);
    setBusy(true);
    setError("");
    try {
      const query = new URLSearchParams({ pageId, rowId: entry.rowId });
      const current = await fetch(`/api/share/${token}?${query}`, {
        cache: "no-store",
      });
      const data = await current.json();
      if (!current.ok) throw new Error(serverMessage(data.error));
      const offset = between(entry.start, day);
      const keep = (value: unknown) =>
        typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)
          ? shift(value.slice(0, 10), offset) + value.slice(10)
          : value;
      const cells: Record<string, unknown> = {
        [startField]: keep(data.cells[startField]),
      };
      if (endField && data.cells[endField])
        cells[endField] = keep(data.cells[endField]);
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
      if (!response.ok) throw new Error(serverMessage(result.error));
      announce(t(`„${entry.title}“ verschoben`, `Moved “${entry.title}”`));
      moved.current = entry.rowId;
      setMoving(null);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div
        className={`public-calendar-grid${weeks ? " with-weeks" : ""}`}
        style={{ "--calendar-weekdays": weekends ? 7 : 5 } as CSSProperties}
      >
        {weeks && (
          <div className="public-calendar-week" title={t("Kalenderwoche", "Calendar week")}>
            {t("KW", "W||calendar week")}
          </div>
        )}
        {labels.map((d) => (
          <div key={d} className="public-calendar-weekday">
            {d}
          </div>
        ))}
        {days.map((day, i) => (
          <Fragment key={day}>
          {weeks && i % labels.length === 0 && (
            <div className="public-calendar-week" title={t("Kalenderwoche", "Calendar week")}>
              <span className="sr-only">{t("Kalenderwoche", "Calendar week")} </span>
              {weeks[i / labels.length]}
            </div>
          )}
          <div
            className={`public-calendar-day${day.startsWith(month) ? "" : " outside"}${over === day ? " drop" : ""}${day === today ? " calendar-today" : ""}`}
            data-day={day}
            aria-current={day === today ? "date" : undefined}
            onDragOver={(e) => {
              if (!editable || busy) return;
              e.preventDefault();
              setOver(day);
            }}
            onDragLeave={() => setOver((d) => (d === day ? null : d))}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const entry = entries.find(
                (x) =>
                  x.rowId === e.dataTransfer.getData("text/x-flowplan-row") &&
                  !x.occurrence,
              );
              if (entry) void move(entry, day);
            }}
          >
            <span className="public-calendar-date">{Number(day.slice(8))}</span>
            {entries
              .filter((e) => e.start <= day && e.end >= day)
              .map((e) => (
                <span
                  key={`${e.rowId}:${e.start}`}
                  className="public-calendar-item"
                >
                  <a
                    className={`public-calendar-entry${e.occurrence ? " occurrence" : ""}`}
                    href={e.href}
                    draggable={editable && !e.occurrence && !busy}
                    onDragStart={(event) =>
                      event.dataTransfer.setData("text/x-flowplan-row", e.rowId)
                    }
                  >
                    {e.title}
                  </a>
                  {editable && !e.occurrence && day === e.start && (
                    <button
                      type="button"
                      className="public-calendar-move"
                      data-move-row={e.rowId}
                      aria-label={t(`${e.title} verschieben`, `Move ${e.title}`)}
                      title={t("Verschieben", "Move")}
                      disabled={busy}
                      onClick={() => {
                        setError("");
                        setMoving(e);
                      }}
                    >
                      <ArrowsLeftRight size={14} aria-hidden="true" />
                    </button>
                  )}
                </span>
              ))}
          </div>
          </Fragment>
        ))}
      </div>
      <Modal open={!!moving} onClose={() => setMoving(null)} title={shown ? t(`${shown.title} verschieben`, `Move ${shown.title}`) : ""}>
        {shown && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const value = new FormData(e.currentTarget).get("day");
              if (typeof value === "string" && value) void move(shown, value);
            }}
          >
            <label>
              {t("Neuer Beginn", "New start")}
              <input
                type="date"
                name="day"
                defaultValue={shown.start}
                autoFocus
                required
              />
            </label>
            {error && (
              <p role="alert" className="field-error">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => setMoving(null)}>
                {t("Abbrechen", "Cancel")}
              </button>
              <button className="button primary" disabled={busy}>
                {t("Verschieben", "Move")}
              </button>
            </div>
          </form>
        )}
      </Modal>
      {error && !moving && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </>
  );
}
