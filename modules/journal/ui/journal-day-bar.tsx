"use client";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { useCallback, useEffect, useState } from "react";
import { CalendarBlank, Crosshair, MapPin } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG, tr } from "@/modules/i18n/locale-tag";
import { formatTimeOfDay } from "@/modules/ui/clock";
import { api } from "@/modules/ui/ui/ui";
import { MeetingNoteButton } from "./meeting-note-button";
import { moodFaces } from "../journal-trackers";
import type { Tracker, EntryData, DayEvent } from "../journal-extras";

const moodNames = [tr("Schlecht", "Bad"), tr("Mäßig", "Poor"), "Okay", tr("Gut", "Good"), tr("Großartig", "Great")];

export function JournalDayBar({
  pageId,
  trackers,
  entry,
  editable,
  onError,
  options = { place: true, events: true },
  ensure,
}: {
  // Which parts the journal shows (set up in the journal's settings).
  options?: { place: boolean; events: boolean };
  // A draft day: a tracker value or place creates it first (false: the
  // day opens elsewhere and the value is not stored here).
  ensure?: () => Promise<boolean>;
  pageId: string;
  trackers: Tracker[];
  entry: EntryData;
  editable: boolean;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [values, setValues] = useState(entry.values);
  const [place, setPlace] = useState(entry.place);
  const [coords, setCoords] = useState(
    entry.lat !== null && entry.lon !== null ? { lat: entry.lat, lon: entry.lon } : null,
  );
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const { data } = usePanelQuery(
    ["journal-events", pageId, zone, options.events],
    (signal) => api<{ events: DayEvent[]; calendarError: string }>(`/api/journals/${pageId}/events?zone=${encodeURIComponent(zone)}`, undefined, {}, signal),
    options.events,
  );
  const events = data?.events;
  const calendarError = data?.calendarError;
  useEffect(() => {
    setValues(entry.values);
    setPlace(entry.place);
    setCoords(entry.lat !== null && entry.lon !== null ? { lat: entry.lat, lon: entry.lon } : null);
  }, [entry]);
  const save = useCallback(
    async (patch: Partial<Omit<EntryData, "values">> & { values?: Record<string, number | boolean | null> }) => {
      try {
        if (ensure && !(await ensure())) return;
        await api("/api/command", { action: "journal.entry", pageId, entry: patch });
      } catch (e) {
        onError(e instanceof Error ? e.message : tr("Das hat nicht geklappt.", "That did not work."));
      }
    },
    [pageId, onError, ensure],
  );
  const setValue = (id: string, value: number | boolean | null) => {
    const next = { ...values };
    if (value === null) delete next[id];
    else next[id] = value;
    setValues(next);
    void save({ values: { [id]: value } });
  };
  const locate = () => {
    if (!navigator.geolocation) return onError(t("Standort wird nicht unterstützt.", "Location is not supported."));
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const next = {
          lat: Math.round(position.coords.latitude * 1e5) / 1e5,
          lon: Math.round(position.coords.longitude * 1e5) / 1e5,
        };
        setCoords(next);
        void save(next);
      },
      () => onError(t("Standort nicht verfügbar.", "Location not available.")),
      { timeout: 10_000, maximumAge: 300_000 },
    );
  };
  const eventTime = (event: DayEvent) =>
    event.timed ? formatTimeOfDay(new Date(event.start), LOCALE_TAG) : t("Ganztägig", "All day");
  // Nothing switched on and no appointments: no bar at all.
  if (!trackers.length && !options.place && !(events?.length || calendarError)) return null;
  return (
    <div className="journal-daybar [display:grid] grid-cols-[minmax(0,_1fr)] gap-fixed-10 m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-18)] p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)] [background:var(--surface)]">
      {trackers.length > 0 && (
        <div className="journal-daybar-trackers flex flex-wrap gap-[theme(--spacing-fixed-10)_theme(--spacing-fixed-18)] items-center">
          {trackers.map((tracker) => {
            const value = values[tracker.id];
            if (tracker.kind === "mood" || tracker.kind === "scale")
              return (
                <div className="journal-daybar-tracker" key={tracker.id} role="group" aria-label={tracker.name}>
                  <span>{tracker.name}</span>
                  <div className={`journal-scale inline-flex gap-fixed-2 ${tracker.kind}`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        disabled={!editable}
                        aria-pressed={value === n}
                        aria-label={tracker.kind === "mood" ? moodNames[n - 1] : `${n}`}
                        title={tracker.kind === "mood" ? moodNames[n - 1] : `${n}`}
                        onClick={() => setValue(tracker.id, value === n ? null : n)}
                      >
                        {tracker.kind === "mood" ? moodFaces[n - 1] : n}
                      </button>
                    ))}
                  </div>
                </div>
              );
            if (tracker.kind === "check")
              return (
                <label className="journal-daybar-tracker check" key={tracker.id}>
                  <input
                    type="checkbox"
                    disabled={!editable}
                    checked={value === true}
                    onChange={(e) => setValue(tracker.id, e.target.checked ? true : null)}
                  />
                  <span>{tracker.name}</span>
                </label>
              );
            return (
              <label className="journal-daybar-tracker number" key={tracker.id}>
                <span>{tracker.name}</span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  disabled={!editable}
                  defaultValue={typeof value === "number" ? value : ""}
                  key={`${tracker.id}-${String(value)}`}
                  onBlur={(e) => {
                    const raw = e.target.value.trim();
                    const next = raw === "" ? null : Number(raw.replace(",", "."));
                    if (next !== null && !Number.isFinite(next)) return;
                    if (next === (typeof value === "number" ? value : null)) return;
                    setValue(tracker.id, next);
                  }}
                />
                {tracker.unit && <small>{tracker.unit}</small>}
              </label>
            );
          })}
        </div>
      )}
      {options.place && (
      <div className="journal-daybar-place">
        <MapPin size={15} />
        <input
          placeholder={t("Ort", "Place")}
          aria-label={t("Ort", "Place")}
          value={place}
          maxLength={120}
          disabled={!editable}
          onChange={(e) => setPlace(e.target.value)}
          onBlur={() => place !== entry.place && void save({ place })}
        />
        {coords ? (
          <>
            <a
              href={`https://www.openstreetmap.org/?mlat=${coords.lat}&mlon=${coords.lon}#map=15/${coords.lat}/${coords.lon}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              {t("Karte", "Map")}
            </a>
            {editable && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setCoords(null);
                  void save({ lat: null, lon: null });
                }}
              >
                {t("Standort entfernen", "Remove location")}
              </button>
            )}
          </>
        ) : (
          editable && (
            <button type="button" className="text-button" onClick={locate}>
              <Crosshair size={14} /> {t("Standort", "Location")}
            </button>
          )
        )}
      </div>
      )}
      {(events?.length || calendarError) ? (
        <div className="journal-daybar-events">
          <CalendarBlank size={15} aria-hidden="true" />
          <ul aria-label={t("Termine", "Events")}>
            {events?.map((event, i) => (
              <li key={`${event.rowId || event.title}-${i}`}>
                <time>{eventTime(event)}</time>
                {event.pageId && event.rowId ? (
                  <a href={`/#page=${event.pageId}&row=${event.rowId}`}>{event.title}</a>
                ) : (
                  <span>{event.title}</span>
                )}
                <small>{event.source}</small>
                {!ensure && <MeetingNoteButton dayId={pageId} event={event} editable={editable} onError={onError} />}
              </li>
            ))}
            {calendarError && <li className="muted">{calendarError}</li>}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
