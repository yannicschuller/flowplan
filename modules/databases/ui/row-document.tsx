"use client";
import { displayDateTime } from "@/modules/shared/display-date";
import { useStatusLabel, useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { ViewBoundary, loadView } from "@/modules/ui/ui/view-fallback";
import { loadHost } from "@/modules/ui/host-slots";
import { Clock, CloudSlash, Plus, SquaresFour, Trash } from "@phosphor-icons/react";
import { api, ApiError, Modal } from "@/modules/ui/ui/ui";
import { VersionChanges } from "@/modules/document-model/ui/version-changes";
import { RecordSkeleton } from "@/modules/ui/ui/skeleton";
import { appCache, recordCachePolicy, rowKey } from "@/modules/shared/swr-cache";
import type { Field, Page, MemberProfile } from "@/modules/shared/types";
import { Select } from "@/modules/ui/ui/select";
import { PlaceholderMenu, editorIn } from "@/modules/database-model/ui/placeholder-menu";
import type { SaveStatus } from "@/modules/document-model/save-status";
import { isPendingRow, onPendingChange, sendPendingNow } from "@/modules/ui/offline-pending";
import { offlineRowGeneration } from "@/modules/offline/ui/offline-uploads";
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
  onChanged: () => Promise<unknown>;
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
  useEffect(() => {
    const check = () => setPending(isPendingRow(pageId, rowId));
    check();
    return onPendingChange(check);
  }, [pageId, rowId]);
  // Saving state as a key (modules/document-model/save-status.ts), put into words where shown.
  // A record opened (or loaded ahead) recently shows at once; the editor's
  // sync and the reload below bring it up to date (modules/shared/swr-cache.ts).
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
    // Offline and not in the device's copy (#47).
    [unavailable, setUnavailable] = useState(false),
    // Deleted meanwhile, or no longer shared with this person (404/403).
    [gone, setGone] = useState(false);
  // `visit`: the record was just opened – it counts for the person's own
  // quick search (#243); the reloads every few seconds do not.
  const refresh = useCallback(async (visit = false) => {
    const next = await api<RowDocumentData>(
      `/api/pages/${pageId}/rows/${rowId}`,
      undefined,
      visit ? { "X-Flowplan-Visit": "1" } : {},
    );
    const cache = appCache();
    cache.set(rowKey(pageId, rowId), next, { policy: recordCachePolicy(cache, pageId) });
    setData((previous) =>
      previous?.generation === next.generation
        ? { ...previous, snapshots: next.snapshots }
        : next,
    );
  }, [pageId, rowId]);
  useEffect(() => {
    if (creating) return;
    if (pending) {
      setData((previous) => previous ?? offlineDocument(rowId));
      setUnavailable(false);
      return;
    }
    let first = true;
    setGone(false);
    // The record is gone (deleted, or no longer shared): no more asking –
    // a tab left open would ask every 8 s for ever, which also looked like
    // probing to the security monitor (#535).
    const lost = (e: unknown) => {
      if (!(e instanceof ApiError) || (e.status !== 404 && e.status !== 403)) return false;
      clearInterval(timer);
      setGone(true);
      return true;
    };
    const load = () =>
      refresh(first).then(
        () => {
          first = false;
          setUnavailable(false);
        },
        (e) => {
          // No connection (fetch fails) and no stored copy of the record.
          if (!navigator.onLine || e instanceof TypeError) setUnavailable(true);
          else if (!lost(e)) onError(e.message);
        },
      );
    // A hidden tab does not ask (#383).
    const timer = setInterval(() => {
      if (navigator.onLine && document.visibilityState !== "hidden") void refresh().catch(lost);
    }, 8000);
    void load();
    // Back online: the record loads by itself.
    const back = () => void load();
    window.addEventListener("online", back);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", back);
    };
  }, [refresh, onError, pending, rowId, creating]);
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
  const onHtml = useCallback(() => {}, []);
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
        <span className="muted" role="status">
          {statusLabel(status)}
        </span>
        <button
          className="icon-button"
          title={notYet ?? t("Datensatz-Versionen", "Record versions")}
          aria-label={t("Datensatz-Versionen", "Record versions")}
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
          userId={userId}
          pages={pages}
          members={members}
          state={data.state}
          html={data.html}
          generation={data.generation}
          draft={draft}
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
        open={history}
        onClose={() => setHistory(false)}
        title={t("Datensatz-Versionen", "Record versions")}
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
        open={saveTemplate}
        onClose={() => setSaveTemplate(false)}
        title={t("Datensatzvorlage speichern", "Save record template")}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act("row.template.save", { name, ...(replaceId ? { replaceId } : {}) })) {
              setSaveTemplate(false);
              setName("");
            }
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
              placeholder="z. B. Projektbriefing"
            />
          </label>
          <p className="muted">
            {t("Eigenschaften und gespeicherter Dokumentinhalt werden übernommen. Berechnete Werte entstehen für jeden neuen Eintrag neu. Platzhalter wie {{Status}} werden beim Anwenden durch die Werte des Eintrags ersetzt.", "Properties and the saved document content are taken over. Calculated values are created anew for every new record. Placeholders like {{Status}} are replaced with the record's values when the template is applied.")}
          </p>
          <button
            className="button primary"
            disabled={status !== "saved"}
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
