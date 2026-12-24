"use client";
import { databaseError, reportBackgroundError, useDatabaseAction, useLatestRequest } from "./database-action";
import { displayDateTime } from "@/modules/shared/display-date";
import { useStatusLabel, useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useState, useCallback, useEffectEvent, useRef } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import dynamic from "@/modules/ui/ui/lazy-view";
import { ViewBoundary, loadView } from "@/modules/ui/ui/view-fallback";
import { loadHost, type Hosts } from "@/modules/ui/host-slots";
import { Clock, CloudSlash, Plus, SquaresFour, Trash } from "@phosphor-icons/react";
import { api, ApiError, Modal } from "@/modules/ui/ui/ui";
import { VersionChanges } from "@/modules/document-model/ui/version-changes";
import { RecordSkeleton } from "@/modules/ui/ui/skeleton";
import { appCache, recordCachePolicy, rowKey } from "@/modules/shared/swr-cache";
import type { Field, Page, MemberProfile } from "@/modules/shared/types";
import { Select } from "@/modules/ui/ui/select";
import { PlaceholderMenu, editorIn } from "@/modules/database-model/ui/placeholder-menu";
import type { SaveStatus } from "@/modules/document-model/save-status";
import { isPendingRow, onPendingChange as subscribePending, sendPendingNow } from "@/modules/ui/offline-pending";
import { offlineRowGeneration } from "@/modules/offline/ui/offline-uploads";
import { documentKey, forgetDocumentLinks, publishDocumentLinks } from "@/modules/ui/page-layout-prefs-client";
const DocumentEditor = dynamic(() => loadView(() => loadHost("editor")), { ssr: false });
type RowDocumentData = {
  html: string;
  state: string;
  generation: string;
  snapshots: { id: string; created_at: string; kind?: string }[];
};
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
  place: Pick<Page, "id" | "workspace_id" | "space_id">;
  userId: string;
  pages: Page[];
  members: MemberProfile[];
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
  onChanged: Parameters<Hosts["databaseView"]["default"]>[0]["onRefresh"];
}) {
  const t = useT();
  const statusLabel = useStatusLabel();
  // Made offline and not on the server yet: nothing to load, and the editor
  // holds its text back until the queue created the record (it waits there
  // behind the record's creation, modules/offline/ui/offline-queue.tsx).
  const [pending, setPending] = useState(() => isPendingRow(pageId, rowId));
  // Opened while it was only on this device: the editor waits like for a
  // page made offline, also once the record is on the server.
  const [madeOffline] = useState(pending);
  // Saving state as a key (modules/document-model/save-status.ts), put into words where shown.
  // A record opened (or loaded ahead) recently shows at once; the editor's
  // sync and the reload below bring it up to date (modules/shared/swr-cache.ts).
  const [data, setData] = useState<RowDocumentData | null>(() =>
      globalThis.window === undefined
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
    // Offline and not in the device's copy (#47).
    [unavailable, setUnavailable] = useState(false),
    // Deleted meanwhile, or no longer shared with this person (404/403).
    [gone, setGone] = useState(false);
  // `visit`: the record was just opened – it counts for the person's own
  // quick search (#243); the reloads every few seconds do not.
  const start = useLatestRequest(rowKey(pageId, rowId));
  const refresh = useCallback(async (current: () => boolean, visit = false) => {
    const next = await api<RowDocumentData>(
      `/api/pages/${pageId}/rows/${rowId}`,
      undefined,
      visit ? { "X-Flowplan-Visit": "1" } : {},
    );
    if (!current()) return;
    const cache = appCache();
    cache.set(rowKey(pageId, rowId), next, { policy: recordCachePolicy(cache, pageId) });
    setData((previous) =>
      previous?.generation === next.generation
        ? { ...previous, snapshots: next.snapshots }
        : next,
    );
  }, [pageId, rowId]);
  const loadFailed = useEffectEvent((cause: unknown) => onError(databaseError(cause)));
  useSubscription(() => {
    const check = () => setPending(isPendingRow(pageId, rowId));
    check();
    const unsubscribe = subscribePending(check);
    if (creating || gone) return unsubscribe;
    if (pending) {
      setData((previous) => previous ?? offlineDocument(rowId));
      setUnavailable(false);
      return unsubscribe;
    }
    let first = true;
    let stopped = false;
    let loading = 0;
    // The record is gone (deleted, or no longer shared): no more asking –
    // a tab left open would ask every 8 s for ever, which also looked like
    // probing to the security monitor (#535).
    const lost = (e: ApiError) => {
      if (e.status !== 404 && e.status !== 403) return false;
      stopped = true;
      clearInterval(timer);
      setGone(true);
      return true;
    };
    const load = async (background = false) => {
      if (stopped || (background && loading)) return;
      loading += 1;
      const current = start();
      const work = async () => {
        try {
          await refresh(() => !stopped && current(), first);
          if (stopped || !current()) return;
          first = false;
          setUnavailable(false);
        } catch (error) {
          if (stopped || !current() || (error instanceof ApiError && lost(error))) return;
          if (background) return;
          if (!navigator.onLine || error instanceof TypeError) setUnavailable(true);
          else loadFailed(error);
        }
      };
      await work().finally(() => {
        loading -= 1;
      });
    };
    // A hidden tab does not ask (#383).
    const timer = setInterval(() => {
      if (navigator.onLine && document.visibilityState !== "hidden") load(true).catch(reportBackgroundError);
    }, 8000);
    // Back online: the record loads by itself.
    const loadForeground = () => { load().catch(reportBackgroundError); };
    loadForeground();
    window.addEventListener("online", loadForeground);
    return () => {
      stopped = true;
      unsubscribe();
      clearInterval(timer);
      window.removeEventListener("online", loadForeground);
    };
  }, [refresh, gone, pending, pageId, rowId, creating, start]);
  // The editor of a record made offline: it saves once the record exists.
  const draft = madeOffline
    ? {
        ensure: async () => {
          if (isPendingRow(pageId, rowId)) {
            sendPendingNow();
            throw new TypeError("Offline record not created yet");
          }
          return true;
        },
      }
    : undefined;
  // Versions and templates are the server's: once the record is there.
  const notYet = pending || creating ? t("Geht, sobald der Eintrag synchronisiert ist.", "Available once the record is synced.") : undefined;
  // What the record's content links, for its sub-page list (#1283,
  // modules/databases/ui/record-sub-pages.tsx): as it loads and while it is typed;
  // forgotten when the record closes.
  const linksKey = documentKey(pageId, rowId);
  const onHtml = useCallback((value: string) => publishDocumentLinks(linksKey, value), [linksKey]);
  const loadedHtml = data?.html;
  useSubscription(() => {
    if (loadedHtml !== undefined) publishDocumentLinks(linksKey, loadedHtml);
    return () => forgetDocumentLinks(linksKey);
  }, [linksKey, loadedHtml]);
  const section = useRef<HTMLElement>(null);
  const { busy, run } = useDatabaseAction(onError);
  function act(action: string, extra: { snapshotId?: string; name?: string; replaceId?: string } = {}) {
    return run(async () => {
      if (!editable || pending || creating || gone) return false;
      await api("/api/command", { action, pageId, rowId, ...extra });
      const current = start();
      await refresh(current).catch((error) => {
        if (!current()) return;
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) setGone(true);
        else reportBackgroundError(error);
      });
      try {
        await onChanged();
      } catch (error) {
        reportBackgroundError(error);
      }
      return true;
    });
  }
  return (
    <section className="row-document" ref={section}>
      <div className="row-document-heading">
        <h3>{t("Inhalt", "Content")}</h3>
        <span className="muted" role="status">
          {statusLabel(status)}
        </span>
        <button
          className="icon-button"
          title={notYet ?? t("Datensatz-Versionen", "Record versions")}
          aria-label={t("Datensatz-Versionen", "Record versions")}
          disabled={pending || creating || gone}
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
            disabled={pending || creating || gone}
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
        <p className="row-template-draft rounded-[theme(--spacing-fixed-8)] muted" role="note">
          {t(
            "Entwurf einer Vorlage: Platzhalter bleiben stehen. Mit „Als Vorlage speichern“ ersetzt du die Vorlage.",
            "Draft of a template: placeholders stay as they are. “Save as template” replaces the template.",
          )}
        </p>
      )}
      {gone ? (
        <div className="empty-state text-center items-center small row-document-offline" role="status">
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
          editable={editable}
          readOnlyHint={readOnlyHint}
          onStatus={setStatus}
          onError={onError}
          onHtml={onHtml}
          toolbarInPlace={inline}
        />
        </ViewBoundary>
      ) : unavailable ? (
        <div className="empty-state text-center items-center small row-document-offline" role="status">
          <CloudSlash size={28} aria-hidden />
          <p>{t("Dieser Eintrag ist offline nicht verfügbar.", "This record is not available offline.")}</p>
          <p>{t("Er wird geladen, sobald du wieder online bist.", "It loads as soon as you are back online.")}</p>
        </div>
      ) : (
        <RecordSkeleton properties={false} />
      )}
      <Modal sheet
        open={history && !gone}
        onClose={() => setHistory(false)}
        title={t("Datensatz-Versionen", "Record versions")}
      >
        {editable && (
          <button
            className="button primary"
            disabled={busy || gone}
            onClick={() => act("row.snapshot")}
          >
            <Plus />
            {t("Aktuelle Version sichern", "Save current version")}
          </button>
        )}
        {data?.snapshots.map((s) => (
          <div className="utility-row flex items-center" key={s.id}>
            <Clock />
            <span>
              {displayDateTime(new Date(s.created_at.replace(" ", "T") + "Z"))}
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
                disabled={busy || gone}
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
          label={displayDateTime(new Date((data.snapshots.find((s) => s.id === changes)?.created_at || "").replace(" ", "T") + "Z"))}
          versions={data.snapshots.map((s) => ({
            id: s.id,
            label: displayDateTime(new Date(s.created_at.replace(" ", "T") + "Z")),
          }))}
          onClose={() => {
            setChanges(null);
            setHistory(true);
          }}
        />
      )}
      <Modal sheet
        open={saveTemplate && !gone && editable}
        onClose={() => !busy && setSaveTemplate(false)}
        title={t("Datensatzvorlage speichern", "Save record template")}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (status !== "saved") return;
            if (await act("row.template.save", { name, ...(!!replaceId && { replaceId }) })) {
              setSaveTemplate(false);
              setName("");
            }
          }}
        >
          {!!templates?.length && (
            <label>
              {t("Speichern als", "Save as")}
              <Select
                disabled={busy}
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
              disabled={busy}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="z. B. Projektbriefing"
            />
          </label>
          <p className="muted">
            {t("Eigenschaften und gespeicherter Dokumentinhalt werden übernommen. Berechnete Werte entstehen für jeden neuen Eintrag neu. Platzhalter wie {{Status}} werden beim Anwenden durch die Werte des Eintrags ersetzt.", "Properties and the saved document content are taken over. Calculated values are created anew for every new record. Placeholders like {{Status}} are replaced with the record's values when the template is applied.")}
          </p>
          <button
            className="button primary"
            disabled={busy || !editable || gone || status !== "saved"}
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
