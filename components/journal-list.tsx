"use client";
// The journal's days as a list (#2015): by month, with years above them once
// there are several, folding, a jump to a month or year and the order. Only
// unfolded months are rendered, so a journal of many years stays fast. What
// a day shows is set up in "Journal einrichten → Übersicht".
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CaretRight, MapPin } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { CountBadge } from "./ui-kit";
import { Select } from "./select";
import { moodFaces, type JournalSettings, type Tracker } from "./journal-parts";
import type { JournalDay } from "./journal-view";
import { isAutoDayTitle } from "@/lib/journal-title";
import { firstOpen, groupDays, shows, type DayOrder } from "@/lib/journal-overview";
import { cellLabel } from "@/lib/cell-label";
import { formatDateValueHere } from "@/lib/clock-date";
import { browserZone, sqlTimestampToIso } from "@/lib/date-values";
import type { PagePropertyDef } from "@/lib/page-properties";
import { LOCALE_TAG, tr } from "@/lib/locale-tag";
import type { Field } from "@/lib/types";

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const monthYear = new Intl.DateTimeFormat(LOCALE_TAG, { month: "long", year: "numeric", timeZone: "UTC" });
const monthOnly = new Intl.DateTimeFormat(LOCALE_TAG, { month: "long", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long", timeZone: "UTC" });
function relative(day: string, today: string) {
  const diff = Math.round((utc(today).getTime() - utc(day).getTime()) / 864e5);
  if (diff === 0) return tr("Heute", "Today");
  if (diff === 1) return tr("Gestern", "Yesterday");
  return tr(`vor ${diff} Tagen`, `${diff} days ago`);
}
const ORDER_KEY = "flowplan:journal-order";
// What was folded by hand, per journal, until the app is loaded again: on
// the way back from a day the list is as it was.
const folds = new Map<string, Record<string, boolean>>();

export type ListMember = { id: string; name: string };

export function JournalList({
  journalId,
  days,
  today,
  settings,
  properties,
  members,
  onOpen,
}: {
  journalId: string;
  // Without today, which has its own card.
  days: JournalDay[];
  today: string;
  settings?: JournalSettings;
  // The page properties of the journal's space.
  properties: PagePropertyDef[];
  members: ListMember[];
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const [order, setOrder] = useState<DayOrder>(() => {
    try {
      return localStorage.getItem(ORDER_KEY) === "oldest" ? "oldest" : "newest";
    } catch {
      return "newest";
    }
  });
  const years = useMemo(() => groupDays(days, order), [days, order]);
  const first = useMemo(() => firstOpen(years), [years]);
  const [byHand, setByHand] = useState<Record<string, boolean>>(() => folds.get(journalId) ?? {});
  const isOpen = (key: string) => byHand[key] ?? first.has(key);
  const fold = (next: Record<string, boolean>) => {
    const all = { ...byHand, ...next };
    folds.set(journalId, all);
    setByHand(all);
  };
  const several = years.length > 1;
  const root = useRef<HTMLDivElement>(null);
  // Jumped to: its heading, once it is rendered. `at` counts the jumps, so
  // the select starts empty again after each.
  const [jump, setJump] = useState({ key: "", at: 0 });
  useEffect(() => {
    if (!jump.key) return;
    const heading = root.current?.querySelector<HTMLElement>(`[data-days="${jump.key}"]`);
    heading?.scrollIntoView({ block: "start" });
    heading?.focus({ preventScroll: true });
  }, [jump]);
  const jumpTo = (key: string) => {
    if (!key) return;
    const month = key.length > 4 ? key : years.find((y) => y.key === key)?.months[0].key;
    fold({ [key.slice(0, 4)]: true, ...(month ? { [month]: true } : {}) });
    setJump({ key, at: jump.at + 1 });
  };
  const heading = (key: string, label: string, count: number) => {
    const open = isOpen(key);
    return (
      <button
        type="button"
        className="journal-group"
        data-days={key}
        aria-expanded={open}
        aria-label={count === 1 ? t(`${label}, 1 Tag`, `${label}, 1 day`) : t(`${label}, ${count} Tage`, `${label}, ${count} days`)}
        onClick={() => fold({ [key]: !open })}
      >
        <CaretRight size={12} aria-hidden="true" />
        <span>{label}</span>{" "}
        <span aria-hidden="true">
          <CountBadge count={count} max={Infinity} />
        </span>
      </button>
    );
  };
  const Month = several ? "h3" : "h2";
  const row = { today, settings, properties, members, onOpen };
  return (
    <div className="journal-list" ref={root}>
      <div className="journal-list-tools">
        {(several || years[0]?.months.length > 1) && (
          <Select key={jump.at} value="" aria-label={t("Zu Monat oder Jahr springen", "Jump to a month or year")} onChange={(e) => jumpTo(e.target.value)}>
            <option value="">{t("Springen zu …", "Jump to …")}</option>
            {years.map((year) => (
              <optgroup key={year.key} label={year.key}>
                {several && <option value={year.key}>{t(`Jahr ${year.key}`, `Year ${year.key}`)}</option>}
                {year.months.map((month) => (
                  <option key={month.key} value={month.key}>
                    {monthYear.format(utc(`${month.key}-01`))}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        )}
        <Select
          value={order}
          aria-label={t("Reihenfolge der Tage", "Order of the days")}
          onChange={(e) => {
            const next = e.target.value === "oldest" ? "oldest" : "newest";
            setOrder(next);
            try {
              localStorage.setItem(ORDER_KEY, next);
            } catch {}
          }}
        >
          <option value="newest">{t("Neueste zuerst", "Newest first")}</option>
          <option value="oldest">{t("Älteste zuerst", "Oldest first")}</option>
        </Select>
      </div>
      {years.map((year) => {
        const months =
          !several || isOpen(year.key)
            ? year.months.map((month) => (
                <section className="journal-month" key={month.key}>
                  <Month>{heading(month.key, (several ? monthOnly : monthYear).format(utc(`${month.key}-01`)), month.days.length)}</Month>
                  {isOpen(month.key) && (
                    <ul>
                      {month.days.map((day) => (
                        <DayRow key={day.id} day={day} {...row} />
                      ))}
                    </ul>
                  )}
                </section>
              ))
            : null;
        return several ? (
          <section className="journal-year" key={year.key}>
            <h2>{heading(year.key, year.key, year.count)}</h2>
            {months}
          </section>
        ) : (
          <Fragment key={year.key}>{months}</Fragment>
        );
      })}
    </div>
  );
}

const trackerValue = (tracker: Tracker, value: number | boolean, t: (de: string, en: string) => string) =>
  typeof value === "boolean"
    ? value
      ? t("Ja", "Yes")
      : ""
    : tracker.kind === "mood"
      ? moodFaces[value - 1] || ""
      : tracker.kind === "scale"
        ? `${value}/5`
        : `${value.toLocaleString(LOCALE_TAG)}${tracker.unit ? ` ${tracker.unit}` : ""}`;

// Relations and rollups come as text (lib/journal-day-properties.ts).
function propertyValue(def: PagePropertyDef, value: unknown, members: ListMember[], t: (de: string, en: string) => string) {
  if (def.type === "checkbox") return value ? t("Ja", "Yes") : "";
  if (def.type === "relation" || def.type === "rollup") return String(value);
  if (def.type === "date") return formatDateValueHere(String(value), browserZone());
  if (def.type === "created_at" || def.type === "updated_at") return formatDateValueHere(String(sqlTimestampToIso(String(value))), browserZone());
  return cellLabel({ id: def.id, name: def.name, type: def.type, options: def.options } as Field, value, { members, t });
}

function DayRow({
  day,
  today,
  settings,
  properties,
  members,
  onOpen,
}: {
  day: JournalDay;
  today: string;
  settings?: JournalSettings;
  properties: PagePropertyDef[];
  members: ListMember[];
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const options = settings?.options;
  const trackers = settings?.trackers ?? [];
  const mood = trackers.find((tracker) => tracker.kind === "mood");
  const feeling = mood && day.values?.[mood.id];
  const face = shows(options, "listMood") && typeof feeling === "number" ? moodFaces[feeling - 1] : null;
  const image = shows(options, "listPhoto") ? day.image : null;
  const shown: { id: string; name: string; value: ReactNode }[] = [];
  for (const id of options?.listTrackers ?? []) {
    const tracker = trackers.find((x) => x.id === id);
    const value = tracker && day.values?.[id];
    const text = tracker && value !== undefined ? trackerValue(tracker, value, t) : "";
    if (text) shown.push({ id: `t:${id}`, name: tracker!.name, value: text });
  }
  for (const id of options?.listProperties ?? []) {
    const def = properties.find((x) => x.id === id);
    const value = day.properties?.[id];
    if (!def || value === undefined) continue;
    const text = propertyValue(def, value, members, t);
    if (text) shown.push({ id, name: def.name, value: text });
  }
  return (
    <li>
      <button type="button" onClick={() => onOpen(day.id)}>
        <span className="journal-day-number">{Number(day.journal_date.slice(8))}</span>
        <span className="journal-day-name">
          {weekday.format(utc(day.journal_date))}
          {!isAutoDayTitle(day.title, day.journal_date, options?.dayTitleCustom) && <small>{day.title}</small>}
          {shows(options, "listExcerpt") && day.excerpt && <span className="journal-day-excerpt">{day.excerpt}</span>}
          {shows(options, "listPlace") && day.place && (
            <span className="journal-day-place">
              <MapPin size={12} /> {day.place}
            </span>
          )}
          {shown.length > 0 && (
            <span className="journal-day-properties">
              {shown.map((p) => (
                <span key={p.id}>
                  <span className="muted">{p.name}</span> {p.value}
                </span>
              ))}
            </span>
          )}
        </span>
        {image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="journal-day-thumb" src={image} alt="" loading="lazy" />
        )}
        <span className="journal-day-when">
          {face && (
            <span className="journal-day-mood" title={t("Stimmung", "Mood")}>
              {face}
            </span>
          )}
          {relative(day.journal_date, today)}
        </span>
      </button>
    </li>
  );
}
