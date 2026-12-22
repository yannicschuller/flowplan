"use client";
// The record's comments and its activity (#1091, modules/databases/row-activity.ts):
// "Kommentare | Aktivität | Alles" above the comments. The activity is read
// when it is shown, oldest at the top like the comments, grouped by day;
// "Ältere laden" fetches the next page. The choice is remembered on this
// device only.
import { Fragment, useCallback, useMemo, useState, type ReactNode } from "react";
import { ArrowBendUpLeft, EnvelopeSimple, ArrowRight, CheckSquare, ClockCounterClockwise, Copy, DownloadSimple, PencilSimple, Plus, Robot, Square, Trash, ArrowsLeftRight, Hash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { formatDateValue, sqlTimestampToIso } from "@/modules/shared/date-values";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { formatDateTime } from "@/modules/ui/clock";
import { clockTime, localDay } from "@/modules/ui/ui/format";
import type { ActivityEntry, ActivityPage, ActivityValue } from "@/modules/databases/row-activity";
import type { Comment } from "@/modules/shared/types";

export type RecordFeedMode = "comments" | "activity" | "all";
const MODE_KEY = "flowplan-record-feed";
function storedMode(): RecordFeedMode {
  try {
    const v = localStorage.getItem(MODE_KEY);
    return v === "activity" || v === "all" ? v : "comments";
  } catch {
    return "comments";
  }
}

type Item = { at: number; key: string; node: ReactNode };

export function RecordActivity({
  pageId,
  rowId,
  refreshKey,
  comments,
  renderComment,
  composer,
}: {
  pageId: string;
  rowId: string;
  // Changes when the record changes: the activity is read again.
  refreshKey: number;
  comments: Comment[];
  renderComment: (comment: Comment, time?: string) => ReactNode;
  composer: ReactNode;
}) {
  const t = useT();
  const [mode, setMode] = useState<RecordFeedMode>(storedMode);
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const choose = (m: RecordFeedMode) => {
    setMode(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {}
  };
  const showsActivity = mode !== "comments";
  const loadActivity = useCallback(
    async (signal: AbortSignal) => (showsActivity ? await api<ActivityPage>(`/api/pages/${pageId}/rows/${rowId}/activity?limit=50`, undefined, {}, signal) : null),
    [pageId, rowId, showsActivity],
  );
  useAbortableTask(loadActivity, {
    reload: refreshKey,
    onSuccess: (page) => {
      if (!page) return;
      setEntries(page.entries);
      setNext(page.next);
      setFailed(false);
    },
    onError: () => setFailed(true),
  });
  const older = async () => {
    if (!next) return;
    setLoading(true);
    try {
      const page = await api<ActivityPage>(`/api/pages/${pageId}/rows/${rowId}/activity?limit=50&before=${encodeURIComponent(next)}`);
      setEntries((current) => [...(current || []), ...page.entries]);
      setNext(page.next);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const items = useMemo(() => {
    const list: Item[] = [];
    if (mode !== "activity")
      for (const c of comments) {
        const at = Date.parse(sqlTimestampToIso(c.created_at));
        list.push({ at: Number.isFinite(at) ? at : 0, key: `c${c.id}`, node: renderComment(c, mode === "all" ? clockTime(new Date(at).toISOString()) : undefined) });
      }
    if (mode !== "comments") for (const e of entries || []) list.push({ at: Date.parse(e.at), key: `a${e.id}`, node: <ActivityLine entry={e} /> });
    // Oldest first, like the comments; the newest next to the composer.
    return list.sort((a, b) => a.at - b.at);
  }, [mode, comments, entries, renderComment]);

  const days = useMemo(() => {
    const out: { day: string; items: Item[] }[] = [];
    for (const item of items) {
      const day = localDay(new Date(item.at));
      if (out.at(-1)?.day !== day) out.push({ day, items: [] });
      out.at(-1)!.items.push(item);
    }
    return out;
  }, [items]);
  const today = localDay();
  const yesterday = localDay(new Date(Date.now() - 864e5));
  const dayName = (day: string) =>
    day === today
      ? t("Heute", "Today")
      : day === yesterday
        ? t("Gestern", "Yesterday")
        : new Date(`${day}T12:00:00`).toLocaleDateString(LOCALE_TAG, { weekday: "short", day: "numeric", month: "short", year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" });

  return (
    <div className="settings-section record-feed">
      <div className="record-feed-head">
        <h3>{mode === "activity" ? t("Aktivität", "Activity") : mode === "all" ? t("Kommentare und Aktivität", "Comments and activity") : t("Kommentare", "Comments")}</h3>
        <div className="segmented record-feed-switch" role="group" aria-label={t("Anzeigen", "Show")}>
          {(
            [
              ["comments", t("Kommentare", "Comments")],
              ["activity", t("Aktivität", "Activity")],
              ["all", t("Alles", "All")],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={mode === value} className={mode === value ? "selected" : ""} onClick={() => choose(value)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {mode === "comments" ? (
        items.map((item) => <Fragment key={item.key}>{item.node}</Fragment>)
      ) : (
        <>
          {next && (
            <button type="button" className="button compact record-feed-more" disabled={loading} onClick={async () => { await older(); }}>
              {t("Ältere laden", "Load older")}
            </button>
          )}
          {failed && <p className="muted">{t("Die Aktivität ließ sich nicht laden.", "The activity could not be loaded.")}</p>}
          {entries === null && !failed && <p className="muted">{t("Lädt …", "Loading …")}</p>}
          {entries !== null && !days.length && <p className="muted">{t("Noch keine Aktivität.", "No activity yet.")}</p>}
          {days.map((d) => (
            <section key={d.day} className="record-feed-day" aria-label={dayName(d.day)}>
              <h4>{dayName(d.day)}</h4>
              <ul>
                {d.items.map((item) => (
                  <li key={item.key}>{item.node}</li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
      {mode !== "activity" && composer}
    </div>
  );
}

function ActivityValueView({ value }: { value?: ActivityValue }) {
  const t = useT();
  if (!value || value.kind === "empty") return <span className="activity-empty">{t("leer", "empty")}</span>;
  switch (value.kind) {
    case "text":
      return <span className="activity-text">{value.text || "–"}</span>;
    case "date":
      return <span className="activity-text">{formatDateValue(value.value)}</span>;
    case "bool":
      return value.value ? (
        <span className="activity-text">
          <CheckSquare size={14} aria-hidden /> {t("an", "on||switch")}
        </span>
      ) : (
        <span className="activity-text">
          <Square size={14} aria-hidden /> {t("aus", "off")}
        </span>
      );
    case "options":
      return (
        <span className="tags">
          {value.values.map((o, i) => (
            <span key={o.name + i} className={o.color ? `tag tag-choice tag-colored opt-${o.color}` : "tag tag-choice"}>
              {o.name}
            </span>
          ))}
        </span>
      );
    case "people":
      return <span className="activity-text">{value.values.map((p) => p.name).join(", ")}</span>;
    case "records": {
      const names = value.values.map((r) => r.title || t("Ohne Titel", "Untitled"));
      if (value.hidden) names.push(value.hidden === 1 ? t("1 verborgener Eintrag", "1 hidden record") : t(`${value.hidden} verborgene Einträge`, `${value.hidden} hidden records`));
      return <span className="activity-text">{names.join(", ")}</span>;
    }
    case "files":
      return <span className="activity-text">{value.count === 1 ? t("1 Datei", "1 file") : t(`${value.count} Dateien`, `${value.count} files`)}</span>;
  }
}

function ActivityLine({ entry: e }: { entry: ActivityEntry }) {
  const t = useT();
  const who =
    e.automation !== undefined
      ? e.automation
        ? t(`Automation „${e.automation}“`, `Automation “${e.automation}”`)
        : t("Automation", "Automation")
      : e.kind === "reply_received"
        ? t("Anfragende Person", "Requester")
        : e.actor.name || t("Jemand", "Someone");
  const source = e.source?.title || t("Ohne Titel", "Untitled");
  let icon: ReactNode, what: ReactNode;
  switch (e.kind) {
    case "change":
      icon = <PencilSimple size={14} aria-hidden />;
      what = (
        <>
          <span className="activity-field">{e.field?.name}</span>
          <span className="activity-change">
            <ActivityValueView value={e.from} />
            <ArrowRight size={12} aria-label={t("zu", "to")} />
            <ActivityValueView value={e.to} />
          </span>
        </>
      );
      break;
    case "created":
      icon = <Plus size={14} aria-hidden />;
      what = t("hat den Eintrag erstellt", "created the record");
      break;
    case "duplicated":
      icon = <Copy size={14} aria-hidden />;
      what = e.source ? t(`hat ihn aus „${source}“ dupliziert`, `duplicated it from “${source}”`) : t("hat ihn dupliziert", "duplicated it");
      break;
    case "moved":
      icon = <ArrowsLeftRight size={14} aria-hidden />;
      what = e.source ? t(`hat ihn aus „${source}“ hierher verschoben`, `moved it here from “${source}”`) : t("hat ihn hierher verschoben", "moved it here");
      break;
    case "imported":
      icon = <DownloadSimple size={14} aria-hidden />;
      what = t("hat ihn importiert", "imported it");
      break;
    case "deleted":
      icon = <Trash size={14} aria-hidden />;
      what = t("hat ihn gelöscht", "deleted it");
      break;
    case "restored":
      icon = <ClockCounterClockwise size={14} aria-hidden />;
      what = e.version ? t("hat eine Version der Datenbank wiederhergestellt", "restored a version of the database") : t("hat ihn wiederhergestellt", "restored it");
      break;
    case "tickets":
      icon = <Hash size={14} aria-hidden />;
      what = t("hat vorhandene Nummern als Ticketnummern übernommen", "kept existing numbers as ticket numbers");
      break;
    // Replies to requesters by e-mail (#1093).
    case "reply_sent":
      icon = <EnvelopeSimple size={14} aria-hidden />;
      what = t("hat der anfragenden Person per E-Mail geantwortet", "replied to the requester by e-mail");
      break;
    case "reply_received":
      icon = <ArrowBendUpLeft size={14} aria-hidden />;
      what = t("hat per E-Mail geantwortet", "answered by e-mail");
      break;
  }
  return (
    <div className={`activity-entry activity-${e.kind}`}>
      <span className="activity-icon">{e.automation !== undefined ? <Robot size={14} aria-hidden /> : icon}</span>
      <span className="activity-line">
        <strong>{who}</strong> {what}
      </span>
      <time dateTime={e.at} title={formatDateTime(new Date(e.at), LOCALE_TAG)}>
        {clockTime(e.at)}
      </time>
    </div>
  );
}
