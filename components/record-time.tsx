"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Play, Stop, Trash, Timer } from "@phosphor-icons/react";
import { confirmDanger } from "./confirm-dialog";
import { useT, useLocale } from "./i18n";
import { Select } from "./select";
import { localeTag } from "@/lib/i18n";
import { LoadFailed } from "./load-state";
import { api } from "./ui";
import { formatDuration, parseMinutes, timeEntryDay } from "@/lib/durations";
import { TIMER_CHANGED, offerUndoStart, timerChanged } from "./row-timer";
import { localZone } from "./home/format";
import type { Field, Row } from "@/lib/types";

type Data = {
  total: number;
  running: number | null;
  others: string[];
  // Whom an owner of the database may add time for (#1774).
  people: { id: string; name: string }[];
  entries: { id: string; name: string; mine: boolean; deletable: boolean; addedBy: string | null; start: number; end: number | null; seconds: number; note: string }[];
};

// #1773: a long list shows its newest entries, the rest on request.
const SHOWN_ENTRIES = 5;

// Timer and time entries of a record, for one time tracking property.
export function RecordTime({
  pageId,
  row,
  field,
  estimate,
  editable,
  title,
  onChanged,
  onError,
}: {
  pageId: string;
  row: Row;
  field: Field;
  estimate: number | null;
  editable: boolean;
  // The record's title, for "Timer gestartet: …" (#1030).
  title?: string;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [data, setData] = useState<Data | null>(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  // An empty date is today, local, at the time of adding (#720).
  const [manual, setManual] = useState({ minutes: "", date: "", note: "", person: "" });
  // What is wrong with the duration, told at the field.
  const [wrong, setWrong] = useState<string | null>(null);
  const wrongId = useId();
  const [showAll, setShowAll] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  // The newest read or change; an older one's answer no longer counts.
  const run = useRef(0);
  const load = useCallback(() => {
    const mine = ++run.current;
    return api<Data>(`/api/time-entries?page=${pageId}&row=${row.id}&field=${encodeURIComponent(field.id)}`).then(
      (answer) => {
        if (mine !== run.current) return;
        setData(answer);
        setFailed(null);
      },
      // What is shown stays.
      (e) => {
        if (mine === run.current) setFailed(e);
      },
    );
  }, [pageId, row.id, field.id]);
  useEffect(() => void load(), [load]);
  // Started or stopped elsewhere in this tab (a view's ▶️/⏹️, #963).
  useEffect(() => {
    const reload = () => void load();
    window.addEventListener(TIMER_CHANGED, reload);
    return () => window.removeEventListener(TIMER_CHANGED, reload);
  }, [load]);
  useEffect(() => {
    if (!data?.running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [data?.running]);
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const result = await api<Data & { entryId?: string }>("/api/command", { pageId, rowId: row.id, fieldId: field.id, ...body });
      run.current++;
      setData(result);
      setFailed(null);
      if (body.action === "time.start" || body.action === "time.stop") timerChanged();
      onChanged();
      // #1030: "Timer gestartet: … · Rückgängig".
      if (body.action === "time.start") offerUndoStart(t, { pageId, entryId: result.entryId, title: title || t("Ohne Titel", "Untitled") }, onChanged);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const heading = (
    <h3>
      <Timer aria-hidden /> {field.name}
    </h3>
  );
  if (!data)
    return failed === null ? null : (
      <section className="settings-section record-time" aria-label={field.name}>
        {heading}
        <LoadFailed size="sm" error={failed} onRetry={() => void load()} />
      </section>
    );
  const running = data.running ? Math.max(0, Math.round((now - data.running) / 1000)) : 0;
  const clock = `${Math.floor(running / 3600)}:${String(Math.floor((running % 3600) / 60)).padStart(2, "0")}:${String(running % 60).padStart(2, "0")}`;
  const total = data.entries.filter((e) => e.end !== null).reduce((s, e) => s + e.seconds, 0) + running;
  const over = estimate !== null && total > estimate * 3600;
  const day = (ms: number) => new Date(ms).toLocaleDateString(localeTag(locale), { day: "2-digit", month: "short" });
  const remove = async (e: Data["entries"][number]) => {
    const time = formatDuration(e.seconds);
    const question = t(`Zeiteintrag von ${e.name} vom ${day(e.start)} (${time}) löschen? Das lässt sich nicht rückgängig machen.`, `Delete the time entry of ${e.name} from ${day(e.start)} (${time})? This cannot be undone.`);
    if (await confirmDanger(question, t("Löschen", "Delete"))) await send({ action: "time.delete", entryId: e.id });
  };
  return (
    <section className="settings-section record-time" aria-label={field.name}>
      {heading}
      <div className="record-time-head">
        <strong className={over ? "over" : ""}>{formatDuration(total)}</strong>
        {estimate !== null && (
          <span className="muted">
            {t("von", "of")} {estimate} h {t("geschätzt", "estimated")}
          </span>
        )}
        {editable &&
          (data.running ? (
            <button className="button compact danger" disabled={busy} onClick={() => void send({ action: "time.stop" })}>
              <Stop weight="fill" /> {t("Stopp", "Stop")} <span className="record-time-clock">{clock}</span>
            </button>
          ) : (
            <button className="button compact primary" disabled={busy} onClick={() => void send({ action: "time.start" })}>
              <Play weight="fill" /> {t("Start", "Start||action")}
            </button>
          ))}
      </div>
      {estimate !== null && (
        <div className="progress-track wide" aria-hidden>
          <span className={over ? "over" : ""} style={{ width: `${Math.min(100, (total / (estimate * 3600 || 1)) * 100)}%` }} />
        </div>
      )}
      {data.others.length > 0 && (
        <p className="muted">
          {t("Läuft gerade bei", "Running for")} {data.others.join(", ")}
        </p>
      )}
      {editable && (
        <form
          className={`record-time-add${data.people.length ? " with-person" : ""}`}
          onSubmit={(e) => {
            e.preventDefault();
            const value = parseMinutes(manual.minutes);
            if (value && value > 24 * 60) return setWrong(t("Höchstens 24 Stunden je Eintrag. Teile längere Zeiten auf mehrere Tage auf.", "At most 24 hours per entry. Split longer times over several days."));
            if (!value || value < 1) return setWrong(t("Bitte Minuten, h:mm oder z. B. 1,5h eingeben.", "Please enter minutes, h:mm or e.g. 1.5h."));
            void send({ action: "time.add", minutes: value, date: timeEntryDay(manual.date), note: manual.note, zone: localZone(), ...(manual.person ? { userId: manual.person } : {}) }).then(() =>
              setManual({ ...manual, minutes: "", note: "" }),
            );
          }}
        >
          <input
            aria-label={t("Dauer (Minuten, h:mm oder 1,5h)", "Duration (minutes, h:mm or 1.5h)")}
            placeholder={t("z. B. 45 oder 1:30", "e.g. 45 or 1:30")}
            value={manual.minutes}
            inputMode="text"
            aria-invalid={wrong ? true : undefined}
            aria-describedby={wrong ? wrongId : undefined}
            onChange={(e) => {
              setWrong(null);
              setManual({ ...manual, minutes: e.target.value });
            }}
          />
          <input type="date" aria-label={t("Datum", "Date")} value={timeEntryDay(manual.date)} onChange={(e) => setManual({ ...manual, date: e.target.value })} />
          <input aria-label={t("Notiz", "Note")} placeholder={t("Notiz (optional)", "Note (optional)")} maxLength={300} value={manual.note} onChange={(e) => setManual({ ...manual, note: e.target.value })} />
          {data.people.length > 0 && (
            <Select aria-label={t("Zeit von", "Time of")} value={manual.person} onChange={(e) => setManual({ ...manual, person: e.target.value })}>
              <option value="">{t("Ich", "Me")}</option>
              {data.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
          <button className="button compact" disabled={busy || !manual.minutes}>
            {t("Nachtragen", "Add")}
          </button>
          {wrong && (
            <p id={wrongId} className="field-error" role="alert">
              {wrong}
            </p>
          )}
        </form>
      )}
      {data.entries.length > 0 && (
        <ul className="record-time-entries">
          {(showAll ? data.entries : data.entries.slice(0, SHOWN_ENTRIES)).map((e) => (
            <li key={e.id}>
              <span>{day(e.start)}</span>
              <span>{e.name}</span>
              <span className="muted">{[e.note, e.addedBy && t(`nachgetragen von ${e.addedBy}`, `added by ${e.addedBy}`)].filter(Boolean).join(" · ")}</span>
              <strong>{e.end === null ? t("läuft", "running") : formatDuration(e.seconds)}</strong>
              {editable && e.deletable && e.end !== null && (
                <button className="icon-button" aria-label={t(`Zeiteintrag löschen: ${e.name}, ${day(e.start)}, ${formatDuration(e.seconds)}`, `Delete time entry: ${e.name}, ${day(e.start)}, ${formatDuration(e.seconds)}`)} disabled={busy} onClick={() => void remove(e)}>
                  <Trash />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.entries.length > SHOWN_ENTRIES && (
        <button type="button" className="text-button record-time-more" aria-expanded={showAll} onClick={() => setShowAll((all) => !all)}>
          {showAll ? t("Weniger anzeigen", "Show less") : t(`Alle ${data.entries.length} anzeigen`, `Show all ${data.entries.length}`)}
        </button>
      )}
    </section>
  );
}
