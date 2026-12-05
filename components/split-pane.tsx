"use client";
// Split view: the second frame of the tabs (#279, components/frame-tabs.tsx)
// – opened with "In geteilter Ansicht öffnen", Ctrl/⌘+Shift-click on a
// link or in the page tree, dragging a page or a tab to the right edge
// (side by side) or the bottom edge (stacked, #910, lib/split-layout.ts). The
// pane loads and shows its active tab's page on its own – documents with
// their editor, databases, whiteboards and dashboards – under the frame's
// tab bar, framed as in the main frame (components/page-chrome.tsx, #652):
// cover, icon and title, tags and properties, related pages, sub-pages,
// with the same icon and cover dialogs. It loads its page as the main frame
// does: a kept copy (lib/swr-cache.ts, the same one the main frame keeps)
// shows at once and stays when the fresh one cannot be fetched – offline,
// or while the server restarts (#652). The divider resizes both frames
// with the pointer or the arrow keys (←/→ side by side, ↑/↓ stacked), its
// share kept per device and direction. components/workspace-app.tsx keeps
// which page is open in the address (?split=<id>) and hides the frame on
// narrow screens.
import dynamic from "next/dynamic";
import { ViewBoundary, loadView } from "@/components/view-fallback";
import { useCallback, useEffect, useRef, useState } from "react";
import { SquareSplitHorizontal, SquareSplitVertical } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { api, ApiError, PageSkeleton, reportError } from "./ui";
import type { DatabaseData } from "./database-view";
import { ViewSkeleton } from "./skeleton";
import { readModeIds } from "@/lib/read-mode";
import { featureModules } from "@/lib/feature-modules-client";
import { PAGE_KIND_MODULE } from "@/lib/feature-modules";
import { OfflinePending, PageCover, PageDiscovery, PageHeader, PageMetaBar, SubPages, pageContentClass, type Backlink } from "./page-chrome";
import { PageIconPicker } from "./page-icon-picker";
import { appCache, pageKey, type CachePolicy } from "@/lib/swr-cache";
import { applyQueue, type QueuedChange } from "@/lib/offline-queue";
import type { PageImage } from "@/lib/page-appearance";
import { showsFullWidth } from "@/lib/page-width-pref";
import { pageLocationHash } from "@/lib/page-location";
import type { WorkspaceTaxonomy } from "@/lib/page-properties";
import type { Page, Role, User } from "@/lib/types";
import type { AiStatus } from "@/lib/ai/features";
import { parseSplitRatio, SPLIT_MAX, SPLIT_MIN, splitAtPointer, splitKeyValue, splitRatioKey, type SplitDirection } from "@/lib/split-layout";

const DocumentEditor = dynamic(() => loadView(() => import("./editor")), { ssr: false, loading: () => <PageSkeleton compact /> });
const DatabaseView = dynamic(() => loadView(() => import("./database-view")), { ssr: false, loading: () => <ViewSkeleton /> });
const DashboardView = dynamic(() => loadView(() => import("./dashboard-view")), { ssr: false });
const NotebookView = dynamic(() => loadView(() => import("./notebook/notebook-view")), { ssr: false, loading: () => <PageSkeleton compact /> });
const CoverPicker = dynamic(() => loadView(() => import("./cover-picker").then((m) => ({ default: m.CoverPicker }))), { ssr: false });
const Whiteboard = dynamic(() => loadView(() => import("./whiteboard/whiteboard")), { ssr: false, loading: () => <PageSkeleton compact /> });

type PaneData = DatabaseData & {
  page: Page;
  role: Role;
  html: string;
  state: string | null;
  generation: string;
  whiteboard?: { state: string; generation: string };
  dashboard?: import("./dashboard-view").DashboardPayload;
  notebook?: import("@/lib/notebook").NotebookPayload;
  locked?: { journalId: string };
  journal?: unknown;
  properties?: import("@/lib/page-properties").PageMeta;
  propertiesCollapsed?: boolean | null;
  backlinks?: Backlink[];
  images?: PageImage[];
  encrypted?: unknown;
};

// The editor's HTML is not needed here; one function, so the editor does not restart.
const ignoreHtml = () => {};

// The share the first frame takes, in percent – kept per device, one for
// each direction (lib/split-layout.ts).
export function useSplitRatio(direction: SplitDirection) {
  const read = (d: SplitDirection) => {
    try {
      return parseSplitRatio(localStorage.getItem(splitRatioKey(d)));
    } catch {
      return 50;
    }
  };
  const [ratios, setRatios] = useState(() => ({ side: read("side"), stacked: read("stacked") }));
  const set = useCallback(
    (value: number) => {
      setRatios((r) => ({ ...r, [direction]: value }));
      try {
        localStorage.setItem(splitRatioKey(direction), String(value));
      } catch {}
    },
    [direction],
  );
  return [ratios[direction], set] as const;
}

export function SplitDivider({
  value,
  onChange,
  container,
  direction = "side",
}: {
  value: number;
  onChange: (value: number) => void;
  container: () => HTMLElement | null;
  direction?: SplitDirection;
}) {
  const t = useT();
  const dragging = useRef<number | null>(null);
  const stacked = direction === "stacked";
  return (
    <div
      className={`split-divider${stacked ? " stacked" : ""}`}
      role="separator"
      aria-orientation={stacked ? "horizontal" : "vertical"}
      aria-label={stacked ? t("Höhe der geteilten Ansicht", "Height of the split view") : t("Breite der geteilten Ansicht", "Width of the split view")}
      aria-valuenow={value}
      aria-valuemin={SPLIT_MIN}
      aria-valuemax={SPLIT_MAX}
      aria-valuetext={
        stacked
          ? t(`${value} % oben, ${100 - value} % unten`, `${value} % top, ${100 - value} % bottom`)
          : t(`${value} % links, ${100 - value} % rechts`, `${value} % left, ${100 - value} % right`)
      }
      tabIndex={0}
      onKeyDown={(e) => {
        const next = splitKeyValue(e.key, e.shiftKey, value, direction);
        if (next === null) return;
        e.preventDefault();
        onChange(next);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = e.pointerId;
        document.documentElement.classList.add("split-resizing");
        document.documentElement.classList.toggle("split-resizing-stacked", stacked);
      }}
      onPointerMove={(e) => {
        if (dragging.current !== e.pointerId) return;
        const box = container()?.getBoundingClientRect();
        const next = box ? splitAtPointer(box, e.clientX, e.clientY, direction) : null;
        if (next !== null) onChange(next);
      }}
      onPointerUp={(e) => {
        if (dragging.current !== e.pointerId) return;
        dragging.current = null;
        document.documentElement.classList.remove("split-resizing", "split-resizing-stacked");
      }}
      onPointerCancel={() => {
        dragging.current = null;
        document.documentElement.classList.remove("split-resizing", "split-resizing-stacked");
      }}
      onDoubleClick={() => onChange(50)}
    />
  );
}

export function SplitPane({
  pageId,
  userId,
  userName,
  demo,
  pages,
  members,
  ai,
  transcription,
  tabBar,
  onOpenMain,
  onOpenPage,
  taxonomy,
  spaces,
  recordParents,
  allPagesWide,
  onAddSubPage,
  onChanged,
  reloadRef,
  workspaceId,
  cachePolicy,
  offlineQueue,
  variant = "split",
}: {
  pageId: string;
  userId: string;
  userName: string;
  demo: boolean;
  pages: Page[];
  members: (User & { role?: Role })[];
  ai?: AiStatus;
  transcription: boolean;
  // The frame's tabs (components/frame-tabs.tsx).
  tabBar?: React.ReactNode;
  // Shows the page in the main view instead (its tab moves there).
  onOpenMain: (id: string) => void;
  onOpenPage: (id: string) => void;
  taxonomy: WorkspaceTaxonomy | undefined;
  spaces: { id: string; name: string }[];
  recordParents: { pageId: string; rowId: string }[] | undefined;
  // "Volle Breite" for every page (lib/page-width-pref.ts).
  allPagesWide: boolean;
  // "Unterseite hinzufügen": the new-page dialog of the main frame.
  onAddSubPage: (parentId: string, spaceId: string) => void;
  // After a change made here: the main frame and the tree follow.
  onChanged: () => void;
  // Set to this frame's reload while it shows: the main frame's changes
  // reload it too (the same database open in both frames).
  reloadRef?: React.RefObject<(() => Promise<void>) | null>;
  // The kept copies are shared with the main frame: its workspace and how
  // a page may be kept there (components/workspace-app.tsx).
  workspaceId: string;
  cachePolicy: (data: unknown) => CachePolicy;
  // Changes made offline that wait for the connection (lib/offline-queue.ts).
  offlineQueue: { queue: QueuedChange[]; syncing: boolean };
  // "center": the page in the middle (#859, components/center-page.tsx) –
  // the same page, inside its dialog instead of the right frame.
  variant?: "split" | "center";
}) {
  const t = useT();
  // The page's kept copy (lib/swr-cache.ts): the one the main frame keeps
  // too, so a page open there shows here at once, also without a server.
  const kept = (id: string) => {
    const value = appCache().get<PaneData>(pageKey(id))?.value;
    return value && value.page.workspace_id === workspaceId ? value : null;
  };
  const [data, setData] = useState<PaneData | null>(() => kept(pageId)),
    [failed, setFailed] = useState(false),
    [iconPicker, setIconPicker] = useState(false),
    [coverPicker, setCoverPicker] = useState(false),
    [, setStatus] = useState("Gespeichert");
  const current = useRef(pageId);
  current.current = pageId;
  const shown = useRef(data);
  shown.current = data;
  const policy = useRef(cachePolicy);
  policy.current = cachePolicy;
  const reload = useCallback(async () => {
    const id = current.current;
    try {
      const next = await api<PaneData>(`/api/pages/${id}`);
      if (current.current === id) {
        setData(next);
        setFailed(false);
        // The kept copy for the next visit, in either frame.
        appCache().set(pageKey(id), next, { version: next.page.updated_at, policy: policy.current(next) });
      }
    } catch (error) {
      if (current.current !== id) return;
      // Gone or no longer allowed: the kept copy goes too.
      if (error instanceof ApiError && [403, 404, 423].includes(error.status)) {
        appCache().delete(pageKey(id));
        setData(null);
        setFailed(true);
      }
      // Otherwise (offline, the server restarting) the copy shown stays,
      // as in the main frame (#332); without one the page is not available.
      else if (shown.current?.page.id !== id) setFailed(true);
      throw error;
    }
  }, []);
  useEffect(() => {
    const copy = kept(pageId);
    setData(copy);
    setFailed(false);
    // With a kept copy showing, the failed fetch says nothing: the offline
    // icon in the top bar does (as in the main frame).
    reload().catch((error) => reportError(error, { background: !!copy }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- kept() reads the cache once per page
  }, [pageId, reload]);
  // Databases and dashboards follow changes made elsewhere (documents sync live).
  useEffect(() => {
    if (!data || data.page.kind === "document") return;
    const timer = setInterval(() => {
      if (navigator.onLine && document.visibilityState === "visible") void reload().catch(() => {});
    }, 10000);
    return () => clearInterval(timer);
  }, [data, reload]);
  useEffect(() => {
    if (!reloadRef) return;
    reloadRef.current = reload;
    return () => {
      if (reloadRef.current === reload) reloadRef.current = null;
    };
  }, [reload, reloadRef]);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const mutate = useCallback(
    async (body: Record<string, unknown>) => {
      const result = await api("/api/command", body);
      await reload();
      changed.current();
      return result;
    },
    [reload],
  );
  const onError = useCallback((error: unknown) => void reportError(error), []);
  // For the page's head (title, tags, properties): a refusal shows as a toast.
  const act = useCallback(
    async (body: Record<string, unknown>) => {
      try {
        return await mutate(body);
      } catch (error) {
        reportError(error);
        return null;
      }
    },
    [mutate],
  );
  const page = data?.page || pages.find((p) => p.id === pageId);
  // Read-only while its kind is switched off for the instance (#386).
  const kindOff = !!data && featureModules().off.some((m) => m === (data.page.journal_date ? "journal" : PAGE_KIND_MODULE[data.page.kind]));
  const editable =
    !!data && ["editor", "owner"].includes(data.role) && !data.page.locked && !(data.page.kind === "document" && readModeIds().includes(data.page.id)) && !kindOff;
  // A record or a page linking here: a record opens in the main frame (its
  // dialog), a page in this frame.
  const openHere = (id: string, rowId?: string) => {
    if (rowId) location.hash = pageLocationHash({ pageId: id, rowId });
    else onOpenPage(id);
  };
  let body: React.ReactNode;
  if (failed) body = <div className="loading-content">{t("Seite nicht verfügbar.", "Page not available.")}</div>;
  else if (!data) body = <PageSkeleton kind={page?.kind === "database" ? "database" : "document"} />;
  else if (data.page.kind === "database") {
    const waiting = offlineQueue.queue.filter((c) => c.pageId === data.page.id && c.kind !== "page" && c.kind !== "upload").length;
    body = (
      <>
        <OfflinePending count={waiting} syncing={offlineQueue.syncing} />
        <DatabaseView
          key={data.page.id}
          page={data.page}
          userId={userId}
          onRefresh={reload}
          // With the changes made offline, as in the main frame.
          data={{ ...data, rows: applyQueue(data.rows, offlineQueue.queue, data.page.id, { fields: data.database.fields, creator: userId }) }}
          members={members}
          pages={pages}
          editable={editable}
          ai={ai}
          mutate={mutate}
          onError={onError}
        />
      </>
    );
  } else if (data.page.kind === "whiteboard" && data.whiteboard)
    body = (
      <Whiteboard
        key={`${data.page.id}-${data.whiteboard.generation}`}
        pageId={data.page.id}
        state={data.whiteboard.state}
        generation={data.whiteboard.generation}
        editable={editable}
        pages={pages.map((p) => ({ id: p.id, title: p.title, icon: p.icon, kind: p.kind, journal_date: p.journal_date, aliases: p.aliases }))}
        members={members}
        workspaceId={data.page.workspace_id}
        onReload={reload}
        onError={onError}
        onOpenPage={onOpenPage}
        userId={userId}
        userName={userName}
        demo={demo}
      />
    );
  else if (data.page.kind === "dashboard" && data.dashboard)
    body = (
      <DashboardView
        key={data.page.id}
        pageId={data.page.id}
        dashboard={data.dashboard}
        editable={editable}
        userId={userId}
        members={members}
        pages={pages}
        onRefresh={reload}
        onError={onError}
      />
    );
  else if (data.page.kind === "notebook" && data.notebook)
    body = <NotebookView key={data.page.id} pageId={data.page.id} userId={userId} title={data.page.title} notebook={data.notebook} workspaceId={data.page.workspace_id} editable={editable && !data.page.locked} onError={onError} />;
  // An end-to-end encrypted document is decrypted only in the main view
  // (components/e2ee.tsx): here the fallback below (#885).
  else if (data.page.kind === "document" && !data.locked && !data.journal && !data.encrypted)
    body = (
      <DocumentEditor
        key={`${data.page.id}-${data.generation}`}
        generation={data.generation}
        pageId={data.page.id}
        userId={userId}
        pages={pages}
        captionNumbers={!!data.page.caption_numbers}
        members={members}
        state={data.state}
        html={data.html}
        editable={editable}
        onStatus={setStatus}
        onError={onError}
        onHtml={ignoreHtml}
        transcription={transcription}
      />
    );
  else
    body = (
      <div className="split-unsupported">
        <p>{t("Diese Seite lässt sich nur in der Hauptansicht öffnen.", "This page can only be opened in the main view.")}</p>
        <button type="button" className="button" onClick={() => onOpenMain(pageId)}>
          {t("In der Hauptansicht öffnen", "Open in the main view")}
        </button>
      </div>
    );
  // The document editor with block handles: its head starts where the text
  // starts (#603, .with-block-room in app/globals.css).
  const blockRoom = editable && data?.page.kind === "document" && !data.locked && !data.journal && !data.encrypted;
  const center = variant === "center";
  return (
    <section
      className={center ? "center-pane" : "split-pane"}
      aria-label={center ? undefined : t(`Geteilte Ansicht: ${page?.title || t("Seite", "Page")}`, `Split view: ${page?.title || t("Seite", "Page")}`)}
    >
      {tabBar}
      <div className={center ? "center-pane-scroll" : "split-pane-scroll"} {...(center ? {} : { id: "frame-panel-1", role: "tabpanel" })}>
        {/* The same layout and classes as the main frame's page (#652). */}
        <div className="page-layout">
          {!data ? (
            <article className="page-content">
              <ViewBoundary key={pageId}>{body}</ViewBoundary>
            </article>
          ) : (
            <article className={pageContentClass(data.page, { fullWidth: showsFullWidth(data.page.full_width, allPagesWide), blockRoom: !!blockRoom })}>
              <PageCover page={data.page} images={data.images} onChange={editable ? () => setCoverPicker(true) : undefined} />
              {/* The same actions as in the main frame: with "Cover
                  hinzufügen" the head has the same height there (#652). */}
              <PageHeader
                key={data.page.id}
                page={data.page}
                readOnly={!editable}
                kindOff={kindOff}
                onIcon={editable ? () => setIconPicker(true) : undefined}
                onAddCover={editable && !data.encrypted ? () => setCoverPicker(true) : undefined}
                onTitle={(title) => void act({ action: "page.update", pageId: data.page.id, patch: { title } })}
              />
              {!data.locked && (
                <PageMetaBar
                  page={data.page}
                  taxonomy={taxonomy}
                  meta={data.properties}
                  collapsedChoice={data.propertiesCollapsed}
                  members={members}
                  editable={editable}
                  act={act}
                  spaces={spaces}
                  userId={userId}
                />
              )}
              <ViewBoundary key={pageId}>{body}</ViewBoundary>
              <PageDiscovery
                page={data.page}
                closed={!!data.locked || !!data.encrypted}
                editable={editable}
                backlinks={data.backlinks}
                onOpenRelated={openHere}
                onOpenMention={openHere}
                onOpenBacklink={(p) => openHere(p.id, p.rowId)}
                onLinked={() => void reload().then(() => changed.current(), () => {})}
                onError={onError}
              />
              <SubPages
                page={data.page}
                pages={pages}
                recordParents={recordParents}
                onOpen={(id) => onOpenPage(id)}
                onAdd={editable ? () => onAddSubPage(data.page.id, data.page.space_id) : undefined}
              />
            </article>
          )}
        </div>
      </div>
      <PageIconPicker open={iconPicker && !!data} page={data?.page} images={data?.images || []} onClose={() => setIconPicker(false)} act={act} />
      {coverPicker && data && (
        <CoverPicker
          key={data.page.id}
          page={data.page}
          images={data.images || []}
          removeImage={(fileId) => mutate({ action: "file.delete", fileIds: [fileId], unusedOnly: true })}
          onClose={() => setCoverPicker(false)}
          onSave={async (appearance, base) =>
            !!(await act({
              action: "page.update",
              pageId: data.page.id,
              coverBase: base,
              patch: { cover: appearance.cover, cover_position: appearance.coverPosition },
            }))
          }
        />
      )}
    </section>
  );
}

// While a page from the tree is dragged: the drop zones at the right edge
// (side by side) and, in a window high enough, the bottom edge (stacked).
export function PageEdgeDrop({ canStack, onDrop }: { canStack: boolean; onDrop: (id: string, direction: SplitDirection) => void }) {
  const t = useT();
  const [over, setOver] = useState<SplitDirection | null>(null);
  const zone = (direction: SplitDirection) => (
    <div
      key={direction}
      className={`split-dropzone${direction === "stacked" ? " bottom" : ""}${over === direction ? " over" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("application/x-flowplan-page")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(direction);
      }}
      onDragLeave={() => setOver((o) => (o === direction ? null : o))}
      onDrop={(e) => {
        e.preventDefault();
        const id = e.dataTransfer.getData("application/x-flowplan-page");
        setOver(null);
        if (id) onDrop(id, direction);
      }}
    >
      {direction === "stacked" ? <SquareSplitVertical size={24} aria-hidden="true" /> : <SquareSplitHorizontal size={24} aria-hidden="true" />}
      <span>
        {direction === "stacked"
          ? t("Hier ablegen, um die Seite darunter zu öffnen", "Drop here to open the page below it")
          : t("Hier ablegen, um die Seite daneben zu öffnen", "Drop here to open the page beside it")}
      </span>
    </div>
  );
  return (
    <>
      {zone("side")}
      {canStack && zone("stacked")}
    </>
  );
}

// A screen of the app (start page, inbox, settings …) in the second frame:
// those show in the first frame only.
export function SplitUnsupported({ tabBar, title, onOpenMain, stacked }: { tabBar: React.ReactNode; title: string; onOpenMain: () => void; stacked?: boolean }) {
  const t = useT();
  return (
    <section className="split-pane" aria-label={t(`Geteilte Ansicht: ${title}`, `Split view: ${title}`)}>
      {tabBar}
      <div className="split-pane-scroll" id="frame-panel-1" role="tabpanel">
        <div className="page-content split-unsupported">
          <p>
            {stacked
              ? t(`„${title}“ lässt sich nur in der oberen Ansicht zeigen.`, `“${title}” can only be shown in the top view.`)
              : t(`„${title}“ lässt sich nur in der linken Ansicht zeigen.`, `“${title}” can only be shown in the left view.`)}
          </p>
          <button type="button" className="button" onClick={onOpenMain}>
            {stacked ? t("In der oberen Ansicht öffnen", "Open in the top view") : t("In der linken Ansicht öffnen", "Open in the left view")}
          </button>
        </div>
      </div>
    </section>
  );
}
