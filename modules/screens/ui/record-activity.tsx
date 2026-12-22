"use client";
// The record's comments, its activity (#1091, modules/databases/row-activity.ts) and its
// history (CRM, #1440): "Kommentare | Aktivität | Alles | Verlauf" above the
// comments. The activity is read when it is shown, oldest at the top like
// the comments, grouped by day; "Ältere laden" fetches the next page.
// "Verlauf" adds to comments and changes what happened with the record –
// mails, calls, meetings, notes, appointments and tasks
// (modules/screens/ui/record-history.tsx, loaded when first shown). The choice is
// remembered on this device only.
import { Fragment, useCallback, useMemo, useState, type ReactNode } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { ArrowBendUpLeft, EnvelopeSimple, ArrowRight, CheckSquare, ClockCounterClockwise, Copy, DownloadSimple, PencilSimple, Plus, Robot, Square, Trash, ArrowsLeftRight, Hash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { formatDateValue, sqlTimestampToIso } from "@/modules/shared/date-values";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { formatDateTime } from "@/modules/ui/clock";
import { clockTime } from "@/modules/ui/ui/format";
import { compareFeed } from "@/modules/databases/record-feed";
import { FeedDays, type FeedItem } from "./feed-days";
import type { ActivityEntry, ActivityPage, ActivityValue } from "@/modules/databases/row-activity";
import type { Comment } from "@/modules/shared/types";

const RecordHistory = dynamic(() => import("./record-history"), { ssr: false, loading: () => null });

export type RecordFeedMode = "comments" | "activity" | "all" | "history";
const MODE_KEY = "flowplan-record-feed";
function storedMode(): RecordFeedMode {
  try {
    const v = localStorage.getItem(MODE_KEY);
    return v === "activity" || v === "all" || v === "history" ? v : "comments";
  } catch {
    return "comments";
  }
}

export function RecordActivity({
  pageId,
  rowId,
  refreshKey,
  comments,
  renderComment,
  composer,
  addresses = [],
  editable = false,
}: {
  pageId: string;
  rowId: string;
  // Changes when the record changes: the activity is read again.
  refreshKey: number;
  comments: Comment[];
  renderComment: (comment: Comment, time?: string) => ReactNode;
  composer: ReactNode;
  // The record's e-mail addresses (modules/database-model/record-mail.ts), for its mails in "Verlauf".
  addresses?: string[];
  // May add calls, meetings and notes.
  editable?: boolean;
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
    const list: FeedItem[] = [];
    if (mode !== "activity")
      for (const [seq, c] of comments.entries()) {
        const at = Date.parse(sqlTimestampToIso(c.created_at));
        list.push({ at: Number.isFinite(at) ? at : 0, key: `c${c.id}`, source: "comment", seq, node: renderComment(c, mode !== "comments" ? clockTime(new Date(at).toISOString()) : undefined) });
      }
    if (mode !== "comments") for (const e of entries || []) list.push({ at: Date.parse(e.at), key: `a${e.id}`, source: "activity", seq: Number(e.id), created: e.kind === "created", node: <ActivityLine entry={e} /> });
    // Oldest first, like the comments; the newest next to the composer.
    return list.sort(compareFeed);
  }, [mode, comments, entries, renderComment]);

  return (
    <div className="settings-section record-feed">
      <div className="record-feed-head">
        <h3>{mode === "activity" ? t("Aktivität", "Activity") : mode === "history" ? t("Verlauf", "History") : mode === "all" ? t("Kommentare und Aktivität", "Comments and activity") : t("Kommentare", "Comments")}</h3>
        <div className="segmented record-feed-switch" role="group" aria-label={t("Anzeigen", "Show")}>
          {(
            [
              ["comments", t("Kommentare", "Comments")],
              ["activity", t("Aktivität", "Activity")],
              ["all", t("Alles", "All")],
              ["history", t("Verlauf", "History")],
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
          {mode === "history" ? (
            <RecordHistory pageId={pageId} rowId={rowId} refreshKey={refreshKey} base={items} loaded={entries !== null} addresses={addresses} editable={editable} />
          ) : (
            <>
              {entries !== null && !items.length && <p className="muted">{t("Noch keine Aktivität.", "No activity yet.")}</p>}
              <FeedDays items={items} />
            </>
          )}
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
    <div className="activity-entry">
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
