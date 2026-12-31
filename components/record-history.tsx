"use client";
// "Verlauf" of a record (CRM, #1440): in time order, the record's comments
// and changes (handed in as `base` by components/record-activity.tsx), the
// mails with its addresses – live from the person's unlocked mailboxes
// (components/record-mail-live.ts) and attached ones –, its calls,
// meetings and notes (lib/record-entries.ts), the appointments and tasks
// of other databases that link it, and the tasks in its content with a
// due date (lib/record-history.ts). Above them its last contact and next
// step; below "Anruf", "Treffen", "Notiz" note one by hand.
import { useCallback, useMemo, useRef, useState } from "react";
import { ArrowBendDownRight, CalendarBlank, ChatsCircle, CheckSquare, LockSimple, Note, PaperPlaneTilt, PencilSimple, Phone, Square, Trash, UsersThree } from "@phosphor-icons/react";
import { confirmDanger, confirmDiscard } from "./confirm-dialog";
import { useT } from "./i18n";
import { LoadFailed } from "./load-state";
import { reportError } from "./ui";
import { useReportDirty } from "./settings-draft";
import { useChanged } from "./use-changed";
import { Button, IconButton } from "./ui-kit";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { formatDateTime } from "@/lib/clock";
import { formatDateValueHere } from "@/lib/clock-date";
import { browserZone, isTimed } from "@/lib/date-values";
import { instantOf } from "@/lib/record-contact";
import { pageLocationHash } from "@/lib/page-location";
import type { RecordEntry } from "@/lib/record-entries";
import type { MailCardAttrs } from "@/lib/mail-card";
import { clockTime } from "./home/format";
import { FeedDays, type FeedItem } from "./record-activity";
import { changeRecordEntries, loadRecordHistory, useRecordHistory } from "./record-entries-store";
import { useLiveMails } from "./record-mail-live";
import { AttachedMail, LiveMailLine, openLiveMail } from "./record-mail";
import "@/app/record-crm.css";

type Kind = "call" | "meeting" | "note";
type T = (de: string, en: string) => string;
const KIND_NAMES: Record<Kind, [string, string]> = {
  call: ["Anruf", "Call"],
  meeting: ["Treffen", "Meeting"],
  note: ["Notiz", "Note"],
};
// An entry with its day, for the names of its buttons and the question.
const entryName = (e: RecordEntry, t: T) => {
  const at = formatDateTime(new Date(e.at), LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" });
  return e.kind === "call" ? t(`Anruf vom ${at}`, `call of ${at}`) : e.kind === "meeting" ? t(`Treffen vom ${at}`, `meeting of ${at}`) : t(`Notiz vom ${at}`, `note of ${at}`);
};
const KIND_ICONS = { call: Phone, meeting: UsersThree, note: Note };

// A date value as an instant on the timeline: a day alone at noon, here.
const timelineAt = (value: string) => (isTimed(value) ? instantOf(value) : new Date(`${value.slice(0, 10)}T12:00:00`).getTime());
const dateValueText = (value: string) => formatDateValueHere(value, browserZone());
// Now, as the value of <input type="datetime-local">.
const localNow = (ms = Date.now()) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function Line({ icon, children, at, title }: { icon: React.ReactNode; children: React.ReactNode; at?: string; title?: string }) {
  return (
    <div className="activity-entry history-entry">
      <span className="activity-icon">{icon}</span>
      <span className="activity-line">{children}</span>
      {at ? (
        <time dateTime={at} title={title}>
          {clockTime(at)}
        </time>
      ) : (
        <span />
      )}
    </div>
  );
}

export default function RecordHistory({
  pageId,
  rowId,
  refreshKey,
  base,
  loaded,
  baseFailed,
  onRetryBase,
  addresses,
  editable,
}: {
  pageId: string;
  rowId: string;
  refreshKey: string | number;
  base: FeedItem[];
  loaded: boolean;
  // Why the activity in `base` did not come (null: it did, or it loads).
  baseFailed: unknown;
  onRetryBase: () => void;
  addresses: string[];
  editable: boolean;
}) {
  const t = useT();
  const { data, failed } = useRecordHistory(pageId, rowId, refreshKey);
  const live = useLiveMails(addresses);
  const [form, setForm] = useState<{ kind: Kind; entry?: RecordEntry } | null>(null);
  const open = useRef(form);
  open.current = form;
  // What the open form says about unsaved text.
  const unsaved = useRef(false);
  const report = useCallback((dirty: boolean) => void (unsaved.current = dirty), []);
  const openForm = useCallback(async (next: { kind: Kind; entry?: RecordEntry }) => {
    // The same entry again, or a new one of another kind: the text stays.
    const same = open.current?.entry?.id === next.entry?.id;
    if (same || !unsaved.current || (await confirmDiscard())) setForm(next);
  }, []);

  const items = useMemo(() => {
    const list: FeedItem[] = [...base];
    const attachedKeys = new Set<string>();
    for (const [i, e] of (data?.entries ?? []).entries()) {
      const at = Date.parse(e.at);
      // The server sends the newest first.
      const place = { at, key: `e${e.id}`, source: "entry", seq: -i } as const;
      if (e.kind === "mail" && e.mail) {
        attachedKeys.add(`${e.mail.account}:${e.mail.uid}:${e.mail.subject}`);
        list.push({ ...place, node: <AttachedMail entry={e as RecordEntry & { mail: MailCardAttrs }} t={t} /> });
        continue;
      }
      if (e.kind === "mail") continue;
      const Icon = KIND_ICONS[e.kind];
      const name = entryName(e, t);
      const remove = async () => {
        if (!(await confirmDanger(t(`${name} löschen? Das lässt sich nicht rückgängig machen.`, `Delete the ${name}? This cannot be undone.`), t("Löschen", "Delete")))) return;
        await changeRecordEntries({ action: "delete", pageId, rowId, entryId: e.id }).catch(reportError);
      };
      list.push({
        ...place,
        node: (
          <div className="history-manual">
            <Line icon={<Icon size={14} aria-hidden />} at={e.at} title={formatDateTime(new Date(e.at), LOCALE_TAG)}>
              <strong>{t(...KIND_NAMES[e.kind])}</strong>
              {e.by.name && <span className="muted"> · {e.by.name}</span>}
              {e.text && <span className="history-text">{e.text}</span>}
            </Line>
            {editable && (
              <span className="history-actions">
                <IconButton size="sm" icon={<PencilSimple aria-hidden />} label={t(`${name} bearbeiten`, `Edit ${name}`)} onClick={() => void openForm({ kind: e.kind as Kind, entry: e })} />
                <IconButton size="sm" icon={<Trash aria-hidden />} label={t(`${name} löschen`, `Delete ${name}`)} onClick={() => void remove()} />
              </span>
            )}
          </div>
        ),
      });
    }
    for (const s of data?.serial ?? []) {
      const at = new Date(s.sentAt).toISOString();
      list.push({
        at: s.sentAt,
        key: `s${s.id}`,
        source: "serial",
        node: (
          <Line icon={<PaperPlaneTilt size={14} aria-hidden />} at={at} title={formatDateTime(new Date(at), LOCALE_TAG)}>
            <strong>{s.subject || t("(ohne Betreff)", "(no subject)")}</strong>
            <span className="muted"> · {[t("Serienmail", "Serial mail"), s.sentBy?.name].filter(Boolean).join(" · ")}</span>
          </Line>
        ),
      });
    }
    if (live.state === "ready")
      for (const m of live.envelopes) {
        if (attachedKeys.has(`${m.account}:${m.uid}:${m.subject}`)) continue;
        list.push({
          at: m.date,
          key: `m${m.account}:${m.folder}:${m.uid}`,
          source: "mail",
          node: (
            <button type="button" className="record-mail-open history-mail" onClick={() => openLiveMail(m)} title={t("In Mail öffnen", "Open in Mail")}>
              <LiveMailLine envelope={m} addresses={addresses} t={t} />
            </button>
          ),
        });
      }
    for (const l of data?.linked ?? []) {
      const Icon = l.task ? (l.done ? CheckSquare : Square) : CalendarBlank;
      list.push({
        at: timelineAt(l.date),
        key: `l${l.pageId}:${l.rowId}`,
        source: "linked",
        node: (
          <Line icon={<Icon size={14} aria-hidden />}>
            <a href={pageLocationHash({ pageId: l.pageId, rowId: l.rowId })}>{l.title || t("Ohne Titel", "Untitled")}</a>
            <span className="muted"> · {[l.database, l.task ? (l.done ? t("erledigt", "done") : t("Aufgabe", "Task")) : t("Termin", "Appointment"), dateValueText(l.date)].filter(Boolean).join(" · ")}</span>
          </Line>
        ),
      });
    }
    for (const [i, task] of (data?.tasks ?? []).entries()) {
      if (!task.due) continue;
      list.push({
        at: timelineAt(task.due),
        key: `t${i}`,
        source: "task",
        seq: i,
        node: (
          <Line icon={task.checked ? <CheckSquare size={14} aria-hidden /> : <Square size={14} aria-hidden />}>
            <span className={task.checked ? "history-done" : undefined}>{task.text}</span>
            <span className="muted"> · {t(`fällig ${dateValueText(task.due)}`, `due ${dateValueText(task.due)}`)}</span>
          </Line>
        ),
      });
    }
    return list;
  }, [base, data, live, addresses, editable, pageId, rowId, openForm, t]);

  return (
    <div className="record-history">
      {data && (data.lastContact || data.nextStep) && (
        <dl className="history-summary">
          {data.lastContact && (
            <div>
              <dt>
                <ChatsCircle size={14} aria-hidden /> {t("Letzter Kontakt", "Last contact")}
              </dt>
              <dd>{dateValueText(data.lastContact)}</dd>
            </div>
          )}
          {data.nextStep && (
            <div>
              <dt>
                <ArrowBendDownRight size={14} aria-hidden /> {t("Nächster Schritt", "Next step")}
              </dt>
              <dd>
                {data.nextStep.title || t("Ohne Titel", "Untitled")} · {dateValueText(data.nextStep.date)}
              </dd>
            </div>
          )}
        </dl>
      )}
      {live.state === "locked" && (
        <p className="record-mail-locked">
          <LockSimple size={16} aria-hidden />
          <span>{t("Mail ist gesperrt: Die Mails mit diesem Eintrag erscheinen nach dem Entsperren.", "Mail is locked: the mails with this record show once it is unlocked.")}</span>
          <Button size="sm" onClick={() => (location.hash = "#mail")}>
            {t("Entsperren", "Unlock")}
          </Button>
        </p>
      )}
      {(failed !== null || baseFailed !== null) && (
        <LoadFailed
          size="sm"
          error={failed ?? baseFailed}
          onRetry={() => {
            if (baseFailed !== null) onRetryBase();
            if (failed !== null) void loadRecordHistory(pageId, rowId);
          }}
        />
      )}
      {loaded && data && !items.length && <p className="muted">{t("Noch nichts im Verlauf.", "Nothing in the history yet.")}</p>}
      <FeedDays items={items} />
      {editable && (
        <div className="history-add" role="group" aria-label={t("Im Verlauf festhalten", "Note in the history")}>
          {(Object.keys(KIND_NAMES) as Kind[]).map((kind) => {
            const Icon = KIND_ICONS[kind];
            return (
              <Button key={kind} size="sm" icon={<Icon aria-hidden />} aria-pressed={form?.kind === kind && !form.entry} onClick={() => void openForm({ kind })}>
                {t(...KIND_NAMES[kind])}
              </Button>
            );
          })}
        </div>
      )}
      {form && <EntryForm key={form.entry?.id ?? "new"} onDirty={report} pageId={pageId} rowId={rowId} kind={form.kind} entry={form.entry} t={t} onDone={() => setForm(null)} />}
    </div>
  );
}

function EntryForm({ onDirty, pageId, rowId, kind, entry, t, onDone }: { onDirty: (dirty: boolean) => void; pageId: string; rowId: string; kind: Kind; entry?: RecordEntry; t: T; onDone: () => void }) {
  const [when, setWhen] = useState(() => localNow(entry ? Date.parse(entry.at) : undefined));
  const [text, setText] = useState(entry?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useReportDirty(useChanged({ when, text }) && !busy, onDirty);
  const save = async () => {
    const at = new Date(when);
    if (Number.isNaN(at.getTime())) return setError(t("Bitte Datum und Uhrzeit prüfen.", "Please check the date and time."));
    setBusy(true);
    setError("");
    try {
      if (entry) await changeRecordEntries({ action: "update", pageId, rowId, entryId: entry.id, at: at.toISOString(), text });
      else await changeRecordEntries({ action: "add", pageId, rowId, kind, at: at.toISOString(), text });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form
      className="history-form"
      aria-label={t(...KIND_NAMES[kind])}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="history-form-when">
        {t("Wann", "When")}
        <input type="datetime-local" value={when} required onChange={(e) => setWhen(e.target.value)} />
      </label>
      <label className="history-form-text">
        {kind === "call" ? t("Worum ging es?", "What was it about?") : kind === "meeting" ? t("Was wurde besprochen?", "What was discussed?") : t("Notiz", "Note")}
        <textarea value={text} rows={3} maxLength={4000} autoFocus onChange={(e) => setText(e.target.value)} />
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="history-form-actions">
        <Button onClick={onDone}>{t("Abbrechen", "Cancel")}</Button>
        <Button type="submit" variant="primary" loading={busy}>
          {t("Speichern", "Save")}
        </Button>
      </div>
    </form>
  );
}
