"use client";
import { errorText } from "@/modules/platform/error-message";
import { DatePart } from "@/modules/ui/ui/date-part";
import { displayDate } from "@/modules/shared/display-date";
import { useId, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Play, Stop, Trash, Timer } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { Select } from "@/modules/ui/ui/select";
import { api } from "@/modules/ui/ui/ui";
import { clockText, entrySeconds, formatDuration, parseMinutes, timeEntryDay } from "@/modules/shared/durations";
import { TIMER_CHANGED, offerUndoStart, timerChanged } from "@/modules/ui/ui/row-timer";
import { localZone } from "@/modules/ui/ui/format";
import type { recordTime } from "../time-tracking";
import type { Field, Row } from "@/modules/shared/types";

type Data = Awaited<ReturnType<typeof recordTime>>;
type TimeAction =
  | { action: "time.start" | "time.stop" }
  | { action: "time.add"; minutes: number; date: string; note: string; zone: string; userId?: string }
  | { action: "time.delete"; entryId: string };

// #1773: a long list shows its newest entries, the rest on request.
const SHOWN_ENTRIES = 5;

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
  const [data, setData] = useState<Data | null>(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  // An empty date is today, local, at the time of adding (#720).
  const [manual, setManual] = useState({ minutes: "", date: "", note: "", person: "" });
  // What is wrong with the duration, told at the field.
  const [wrong, setWrong] = useState<string | null>(null);
  const wrongId = useId();
  const [showAll, setShowAll] = useState(false);
  useSubscription(() => {
    const reload = () => {
      api<Data>(`/api/time-entries?page=${pageId}&row=${row.id}&field=${encodeURIComponent(field.id)}`)
        .then(setData)
        .catch(() => setData(null));
    };
    reload();
    // Started or stopped elsewhere in this tab (a view's ▶️/⏹️, #963).
    window.addEventListener(TIMER_CHANGED, reload);
    return () => window.removeEventListener(TIMER_CHANGED, reload);
  }, [pageId, row.id, field.id]);
  useSubscription(() => {
    const timer = data?.running ? setInterval(() => setNow(Date.now()), 1000) : undefined;
    return () => clearInterval(timer);
  }, [data?.running]);
  const send = async (body: TimeAction) => {
    setBusy(true);
    try {
      const result = await api<Data & { entryId?: string }>("/api/command", { pageId, rowId: row.id, fieldId: field.id, ...body });
      setData(result);
      if (body.action === "time.start" || body.action === "time.stop") timerChanged();
      onChanged();
      if (body.action === "time.start") offerUndoStart(t, { pageId, entryId: result.entryId, title: title || t("Ohne Titel", "Untitled") }, onChanged);
    } catch (e) {
      onError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (!data) return null;
  const running = data.running ? entrySeconds(data.running, null, now) : 0;
  const total = data.entries.filter((e) => e.end !== null).reduce((s, e) => s + e.seconds, 0) + running;
  const over = estimate !== null && total > estimate * 3600;
  const day = (ms: number) => displayDate(ms);
  const withPerson = data.people.length > 0;
  return (
    <section className="settings-section record-time" aria-label={field.name}>
      <h3>
        <Timer aria-hidden /> {field.name}
      </h3>
      <div className="record-time-head flex flex-wrap items-center gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] mb-fixed-8">
        <strong className={over ? "over" : ""}>{formatDuration(total)}</strong>
        {estimate !== null && (
          <span className="muted">
            {t("von", "of")} {estimate} h {t("geschätzt", "estimated")}
          </span>
        )}
        {editable &&
          (data.running ? (
            <button className="button compact danger" disabled={busy} onClick={() => send({ action: "time.stop" })}>
              <Stop weight="fill" /> {t("Stopp", "Stop")} <span className="record-time-clock [font-family:var(--font-mono)] [font-variant-numeric:tabular-nums]">{clockText(running)}</span>
            </button>
          ) : (
            <button className="button compact primary" disabled={busy} onClick={() => send({ action: "time.start" })}>
              <Play weight="fill" /> {t("Start", "Start||action")}
            </button>
          ))}
      </div>
      {estimate !== null && (
        <div className="progress-track overflow-hidden [background:var(--hover)] wide" aria-hidden>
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
          className={cn(
            "record-time-add mb-fixed-10 [&>*]:min-w-0",
            withPerson &&
              "with-person grid-cols-[140px_150px_minmax(0,1fr)_minmax(0,150px)_auto] [@container_record-time_(width<=600px)]:grid-cols-2 [@container_record-time_(width<=300px)]:grid-cols-1",
          )}
          onSubmit={(e) => {
            e.preventDefault();
            const value = parseMinutes(manual.minutes);
            if (value && value > 24 * 60) return setWrong(t("Höchstens 24 Stunden je Eintrag. Teile längere Zeiten auf mehrere Tage auf.", "At most 24 hours per entry. Split longer times over several days."));
            if (!value || value < 1) return setWrong(t("Bitte Minuten, h:mm oder z. B. 1,5h eingeben.", "Please enter minutes, h:mm or e.g. 1.5h."));
            return send({ action: "time.add", minutes: value, date: timeEntryDay(manual.date), note: manual.note, zone: localZone(), ...(!!manual.person && { userId: manual.person }) }).then(() =>
              setManual({ ...manual, minutes: "", note: "" }),
            );
          }}
        >
          <input
            aria-label={t("Dauer (Minuten, h:mm oder 1,5h)", "Duration (minutes, h:mm or 1.5h)")}
            placeholder={t("z. B. 45 oder 1:30", "e.g. 45 or 1:30")}
            value={manual.minutes}
            inputMode="numeric"
            aria-invalid={wrong ? true : undefined}
            aria-describedby={wrong ? wrongId : undefined}
            onChange={(e) => {
              setWrong(null);
              setManual({ ...manual, minutes: e.target.value });
            }}
          />
          <DatePart type="date" aria-label={t("Datum", "Date")} value={timeEntryDay(manual.date)} onChange={(e) => setManual({ ...manual, date: e.target.value })} />
          {/* Where it is narrow: duration and date, the note, then whose time and the button. */}
          <input className={withPerson ? "[@container_record-time_(width<=600px)]:col-span-full" : undefined} aria-label={t("Notiz", "Note")} placeholder={t("Notiz (optional)", "Note (optional)")} maxLength={300} value={manual.note} onChange={(e) => setManual({ ...manual, note: e.target.value })} />
          {withPerson && (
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
        <ul className="record-time-entries display-grid m-[0] p-[0] [list-style:none] [font-size:var(--text-md)]">
          {(showAll ? data.entries : data.entries.slice(0, SHOWN_ENTRIES)).map((e) => (
            <li key={e.id} className="grid-cols-[84px_minmax(0,1fr)_minmax(0,1.4fr)_auto_32px] [@container_record-time_(width<=600px)]:grid-cols-[96px_minmax(0,1fr)_auto_32px] [@container_record-time_(width<=600px)]:gap-y-0">
              <span>{day(e.start)}</span>
              <span>{e.name}</span>
              {/* Where it is narrow the note and who added it get a line of their own. */}
              <span className="muted [@container_record-time_(width<=600px)]:[grid-area:2/2/auto/-1] [@container_record-time_(width<=600px)]:whitespace-normal [@container_record-time_(width<=600px)]:empty:hidden">{[e.note, e.addedBy && t(`nachgetragen von ${e.addedBy}`, `added by ${e.addedBy}`)].filter(Boolean).join(" · ")}</span>
              <strong>{e.end === null ? t("läuft", "running") : formatDuration(e.seconds)}</strong>
              {editable && e.deletable && e.end !== null && (
                <button className="icon-button" aria-label={t("Zeiteintrag löschen", "Delete time entry")} disabled={busy} onClick={() => send({ action: "time.delete", entryId: e.id })}>
                  <Trash />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.entries.length > SHOWN_ENTRIES && (
        <button type="button" className="text-button record-time-more mt-fixed-6" aria-expanded={showAll} onClick={() => setShowAll((all) => !all)}>
          {showAll ? t("Weniger anzeigen", "Show less") : t(`Alle ${data.entries.length} anzeigen`, `Show all ${data.entries.length}`)}
        </button>
      )}
    </section>
  );
}
