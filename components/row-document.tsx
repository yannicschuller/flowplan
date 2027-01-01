"use client";
import { useOnce } from "./use-once";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { formatDateTime } from "@/lib/clock";
import { useStatusLabel, useT } from "./i18n";
import { confirmDanger } from "./confirm-dialog";
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { loadView } from "@/components/load-view";
import { ViewBoundary } from "@/components/view-fallback";
import { Clock, Plus, SquaresFour, Trash } from "@phosphor-icons/react";
import { api, ApiError, apiIfChanged, Modal } from "./ui";
import { VersionChanges } from "./version-changes";
import { LoadState } from "./load-state";
import { RecordSkeleton } from "./skeleton";
import { appCache, recordCachePolicy, rowKey } from "@/lib/swr-cache";
import type { Field, Page, User } from "@/lib/types";
import { Select } from "./select";
import { PlaceholderMenu, editorIn } from "./placeholder-menu";
import type { SaveStatus } from "@/lib/save-status";
import { isPendingRow, onPendingChange, sendPendingNow } from "@/lib/offline-pending";
import { offlineRowGeneration } from "./offline-uploads";
import { liveOpenFor } from "@/lib/live-state";
import { documentKey, forgetDocumentLinks, publishDocumentLinks } from "@/lib/page-layout-prefs-client";
import type { PagePlace } from "./synced-block";
const DocumentEditor = dynamic(() => loadView(() => import("./editor")), { ssr: false });
type RowDocumentData = {
  html: string;
  state: string;
  generation: string;
  snapshots: { id: string; created_at: string; kind?: string }[];
};
// The timed reload of an open record, and with its live channel open.
const RELOAD_MS = 8000;
const LIVE_RELOAD_MS = 60_000;
// A record made offline (#370) starts with an empty document of its own,
// kept on this device. The server creates it blank with the same
// generation when the record is sent, so the editor goes on unchanged.
const offlineDocument = (rowId: string): RowDocumentData => ({ html: "", state: "", generation: offlineRowGeneration(rowId), snapshots: [] });
export default function RowDocument({
  pageId,
  rowId,
  place,
  userId,
  pages,
  members,
  editable,
  fields,
  templates,
  draftOf,
  readOnlyHint,
  creating = false,
  inline = false,
  onError,
  onChanged,
}: {
  // Written inline in a feed, one of many: its formatting toolbar stays in
  // place on a phone until one writes in it (the opened record's docks at
  // the bottom edge, #648).
  inline?: boolean;
  // A new record whose creation the server has not answered yet (#608):
  // nothing to load yet; the document waits (as a skeleton) and is mounted
  // afresh once the record is there.
  creating?: boolean;
  pageId: string;
  rowId: string;
  // The database's page.
  place: PagePlace;
  userId: string;
  pages: Page[];
  members: User[];
  editable: boolean;
  // The database's properties, for the placeholder menu of templates.
  fields?: Field[];
  // Record templates (an edited one can be replaced).
  templates?: { id: string; name: string }[];
  // This record is a template opened for editing.
  draftOf?: string;
  // Why task boxes cannot be ticked (reading mode, #278).
  readOnlyHint?: string;
  onError: (s: string) => void;
  onChanged: () => Promise<unknown>;
}) {
  const t = useT();
  const statusLabel = useStatusLabel();
  // Made offline and not on the server yet: nothing to load, and the editor
  // holds its text back until the queue created the record (it waits there
  // behind the record's creation, components/offline-queue.tsx).
  const [pending, setPending] = useState(() => isPendingRow(pageId, rowId));
  // Opened while it was only on this device: the editor waits like for a
  // page made offline, also once the record is on the server.
  const [madeOffline] = useState(pending);
  const savingTemplate = useOnce();
  // For the text's own values (#2006). The database reloads often; the
  // editor only renders again (its memo) when a property changed.
  const fieldsKey = fields && JSON.stringify(fields.map(({ id, name, type }) => ({ id, name, type })));
  const recordFields = useMemo(() => (fieldsKey ? (JSON.parse(fieldsKey) as Pick<Field, "id" | "name" | "type">[]) : undefined), [fieldsKey]);
  useEffect(() => {
    const check = () => setPending(isPendingRow(pageId, rowId));
    check();
    return onPendingChange(check);
  }, [pageId, rowId]);
  // Saving state as a key (lib/save-status.ts), put into words where shown.
  // A record opened (or loaded ahead) recently shows at once; the editor's
  // sync and the reload below bring it up to date (lib/swr-cache.ts).
  const [data, setData] = useState<RowDocumentData | null>(() =>
      typeof window === "undefined"
        ? null
        : (appCache().get<RowDocumentData>(rowKey(pageId, rowId))?.value ?? (isPendingRow(pageId, rowId) ? offlineDocument(rowId) : null)),
    ),
    [status, setStatus] = useState<SaveStatus>("loading"),
    [history, setHistory] = useState(false),
    [changes, setChanges] = useState<string | null>(null),
    [saveTemplate, setSaveTemplate] = useState(false),
    [name, setName] = useState(""),
    // "" saves a new template; an id replaces that template.
    [replaceId, setReplaceId] = useState(""),
    // Why it did not come (offline and not in the device's copy, #47).
    [failed, setFailed] = useState<unknown>(null),
    [attempt, setAttempt] = useState(0),
    // Deleted meanwhile, or no longer shared with this person (404/403).
    [gone, setGone] = useState(false);
  const shown = useRef(data);
  shown.current = data;
  const retry = () => {
    setFailed(null);
    setAttempt((n) => n + 1);
  };
  // Unchanged (304) the answer is the same object: nothing to keep or show.
  const answered = useRef<RowDocumentData | null>(null);
  // `visit`: the record was just opened – it counts for the person's own
  // quick search (#243); the reloads every few seconds do not.
  const refresh = useCallback(async (visit = false) => {
    const next = await apiIfChanged<RowDocumentData>(`/api/pages/${pageId}/rows/${rowId}`, visit ? { "X-Flowplan-Visit": "1" } : {});
    if (next === answered.current) return;
    answered.current = next;
    const cache = appCache();
    cache.set(rowKey(pageId, rowId), next, { policy: recordCachePolicy(cache, pageId) });
    // The text is the editor's; only the versions are taken from here.
    setData((previous) =>
      previous?.generation !== next.generation ? next : JSON.stringify(previous.snapshots) === JSON.stringify(next.snapshots) ? previous : { ...previous, snapshots: next.snapshots },
    );
  }, [pageId, rowId]);
  const statusNow = useRef(status);
  statusNow.current = status;
  useEffect(() => {
    if (creating) return;
    if (pending) {
      setData((previous) => previous ?? offlineDocument(rowId));
      setFailed(null);
      return;
    }
    let first = true;
    setGone(false);
    // The record is gone (deleted, or no longer shared): no more asking –
    // a tab left open would ask every 8 s for ever, which also looked like
    // probing to the security monitor (#535).
    const lost = (e: unknown) => {
      // Not on the word of a proxy while the server restarts (#284).
      if (!(e instanceof ApiError) || e.transient || (e.status !== 404 && e.status !== 403)) return false;
      clearInterval(timer);
      setGone(true);
      return true;
    };
    const load = () =>
      refresh(first).then(
        () => {
          first = false;
          setFailed(null);
        },
        (e) => {
          // With a stored copy of the record that one stays; without one
          // the reason stands in its place (LoadFailed).
          if (lost(e)) return;
          setFailed(e);
          if (shown.current && navigator.onLine && !(e instanceof TypeError)) onError(e.message);
        },
      );
    // A hidden tab does not ask (#383). While the editor's live channel is
    // open it brings the text by itself: then only now and then, for the
    // versions and a record deleted elsewhere.
    let last = Date.now();
    const timer = setInterval(() => {
      if (!navigator.onLine || document.visibilityState === "hidden") return;
      const upToDate = liveOpenFor(pageId, rowId) && statusNow.current !== "reloading" && statusNow.current !== "retrying";
      if (upToDate && Date.now() - last < LIVE_RELOAD_MS) return;
      last = Date.now();
      void refresh().then(() => setFailed(null), lost);
    }, RELOAD_MS);
    void load();
    // Back online: the record loads by itself.
    const back = () => shown.current && void load();
    window.addEventListener("online", back);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", back);
    };
  }, [refresh, onError, pending, pageId, rowId, creating, attempt]);
  // The editor found a newer generation (a version restored elsewhere): it
  // waits for this record's new text.
  useEffect(() => {
    if (status === "reloading") void refresh().catch(() => {});
  }, [status, refresh]);
  // The editor of a record made offline: it saves once the record exists.
  const draft = useMemo(
    () =>
      madeOffline
        ? {
            ensure: async () => {
              if (isPendingRow(pageId, rowId)) {
                sendPendingNow();
                throw new TypeError("Offline record not created yet");
              }
              return true;
            },
          }
        : undefined,
    [madeOffline, pageId, rowId],
  );
  // Versions and templates are the server's: once the record is there.
  const notYet = pending || creating ? t("Geht, sobald der Eintrag synchronisiert ist.", "Available once the record is synced.") : undefined;
  // What the record's content links, for its sub-page list (#1283,
  // components/record-sub-pages.tsx): as it loads and while it is typed.
  const linksKey = documentKey(pageId, rowId);
  const onHtml = useCallback((value: string) => publishDocumentLinks(linksKey, value), [linksKey]);
  const loadedHtml = data?.html;
  useEffect(() => {
    if (loadedHtml === undefined) return;
    publishDocumentLinks(linksKey, loadedHtml);
  }, [linksKey, loadedHtml]);
  useEffect(() => () => forgetDocumentLinks(linksKey), [linksKey]);
  const section = useRef<HTMLElement>(null);
  async function act(action: string, extra: Record<string, unknown> = {}) {
    try {
      await api("/api/command", { action, pageId, rowId, ...extra });
      await refresh();
      await onChanged();
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    }
  }
  return (
    <section className="row-document" ref={section}>
      <div className="row-document-heading">
        <h3>{t("Inhalt", "Content")}</h3>
        <span className={status === "failed" ? "save-status-alert" : "muted"} role="status">
          {statusLabel(status)}
        </span>
        <button
          className="icon-button"
          title={notYet ?? t("Versionen des Eintrags", "Record versions")}
          aria-label={t("Versionen des Eintrags", "Record versions")}
          disabled={pending || creating}
          onClick={() => setHistory(true)}
        >
          <Clock size={18} />
        </button>
        {editable && fields && fields.length > 0 && (
          <PlaceholderMenu
            fields={fields}
            onInsert={(text) => {
              const editor = editorIn(section.current);
              if (!editor) return;
              editor.chain().focus().insertContent(text).run();
            }}
          />
        )}
        {editable && (
          <button
            className="button compact"
            disabled={pending || creating}
            title={notYet}
            onClick={() => {
              const draft = templates?.find((x) => x.id === draftOf);
              setReplaceId(draft?.id || "");
              setName(draft?.name || "");
              setSaveTemplate(true);
            }}
          >
            <SquaresFour />
            {t("Als Vorlage speichern", "Save as template")}
          </button>
        )}
      </div>
      {draftOf && editable && (
        <p className="row-template-draft muted" role="note">
          {t(
            "Entwurf einer Vorlage: Platzhalter bleiben stehen. Mit „Als Vorlage speichern“ ersetzt du die Vorlage.",
            "Draft of a template: placeholders stay as they are. “Save as template” replaces the template.",
          )}
        </p>
      )}
      {gone ? (
        <div className="empty-state small" role="status">
          <Trash size={28} aria-hidden />
          <p>{t("Diesen Eintrag gibt es nicht mehr – er wurde gelöscht, oder du hast keinen Zugriff mehr.", "This record no longer exists – it was deleted, or you no longer have access.")}</p>
        </div>
      ) : data ? (
        <ViewBoundary key={rowId}>
        <DocumentEditor
          key={`${rowId}-${data.generation}`}
          pageId={pageId}
          rowId={rowId}
          place={place}
          userId={userId}
          pages={pages}
          members={members}
          state={data.state}
          html={data.html}
          generation={data.generation}
          draft={draft}
          templateDraft={!!draftOf}
          recordFields={recordFields}
          editable={editable}
          readOnlyHint={readOnlyHint}
          onStatus={setStatus}
          onError={onError}
          onHtml={onHtml}
          toolbarInPlace={inline}
        />
        </ViewBoundary>
      ) : (
        <LoadState size="sm" error={failed} onRetry={retry}>
          <RecordSkeleton properties={false} />
        </LoadState>
      )}
      <Modal sheet
        open={history}
        onClose={() => setHistory(false)}
        title={t("Versionen des Eintrags", "Record versions")}
      >
        {editable && (
          <button
            className="button primary"
            onClick={() => act("row.snapshot")}
          >
            <Plus />
            {t("Aktuelle Version sichern", "Save current version")}
          </button>
        )}
        {data?.snapshots.map((s) => (
          <div className="utility-row" key={s.id}>
            <Clock />
            <span>
              {formatDateTime(new Date(s.created_at.replace(" ", "T") + "Z"), LOCALE_TAG)}
              {s.kind === "unsent" && ` · ${t("Nicht gesendete Änderungen", "Unsent changes")}`}
            </span>
            <button
              className="button compact"
              onClick={() => {
                setHistory(false);
                setChanges(s.id);
              }}
            >
              {t("Änderungen", "Changes")}
            </button>
            {editable && (
              <button
                className="button compact"
                onClick={async () => {
                  // Asked first (#943); the current text is kept as a version.
                  if (!(await confirmDanger(t("Diese Version wiederherstellen? Der aktuelle Stand wird vorher als Version gesichert.", "Restore this version? The current state is saved as a version first."), t("Wiederherstellen", "Restore")))) return;
                  if (await act("row.snapshot.restore", { snapshotId: s.id }))
                    setHistory(false);
                }}
              >
                {t("Wiederherstellen", "Restore")}
              </button>
            )}
          </div>
        ))}
        {!data?.snapshots.length && (
          <p className="muted">{t("Noch keine gesicherten Versionen.", "No saved versions yet.")}</p>
        )}
      </Modal>
      {changes && data && (
        <VersionChanges
          pageId={pageId}
          rowId={rowId}
          editable={editable}
          snapshotId={changes}
          label={formatDateTime(new Date((data.snapshots.find((s) => s.id === changes)?.created_at || "").replace(" ", "T") + "Z"), LOCALE_TAG)}
          versions={data.snapshots.map((s) => ({
            id: s.id,
            label: formatDateTime(new Date(s.created_at.replace(" ", "T") + "Z"), LOCALE_TAG),
          }))}
          onClose={() => {
            setChanges(null);
            setHistory(true);
          }}
        />
      )}
      <Modal sheet
        open={saveTemplate}
        onClose={() => setSaveTemplate(false)}
        title={t("Eintragsvorlage speichern", "Save record template")}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void savingTemplate.run(async () => {
              if (await act("row.template.save", { name, ...(replaceId ? { replaceId } : {}) })) {
                setSaveTemplate(false);
                setName("");
              }
            });
          }}
        >
          {!!templates?.length && (
            <label>
              {t("Speichern als", "Save as")}
              <Select
                value={replaceId}
                onChange={(e) => {
                  setReplaceId(e.target.value);
                  const replaced = templates.find((x) => x.id === e.target.value);
                  if (replaced) setName(replaced.name);
                }}
              >
                <option value="">{t("Neue Vorlage", "New template")}</option>
                {templates.map((x) => (
                  <option key={x.id} value={x.id}>
                    {t(`„${x.name}“ ersetzen`, `Replace “${x.name}”`)}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label>
            {t("Name", "Name")}
            <input
              autoFocus
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("z. B. Projektbriefing", "e.g. Project briefing")}
            />
          </label>
          <p className="muted">
            {t("Eigenschaften und gespeicherter Dokumentinhalt werden übernommen. Berechnete Werte entstehen für jeden neuen Eintrag neu. Platzhalter wie {{Status}} werden beim Anwenden durch die Werte des Eintrags ersetzt.", "Properties and the saved document content are taken over. Calculated values are created anew for every new record. Placeholders like {{Status}} are replaced with the record's values when the template is applied.")}
          </p>
          <button
            className="button primary"
            disabled={savingTemplate.busy || status !== "saved"}
          >
            {t("Vorlage speichern", "Save template")}
          </button>
          {status !== "saved" && (
            <p className="muted">
              {t("Bitte warten, bis der Dokumentinhalt gespeichert ist.", "Please wait until the document content is saved.")}
            </p>
          )}
        </form>
      </Modal>
    </section>
  );
}
