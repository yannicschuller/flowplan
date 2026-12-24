"use client";
// Split view: a frame of the tabs beside the main one (#279, up to three
// since #993, modules/app-shell/ui/frame-tabs.tsx) – opened with "In geteilter Ansicht öffnen", Ctrl/⌘+Shift-click on a
// link or in the page tree, dragging a page or a tab to the right edge
// (side by side) or the bottom edge (stacked, #910, modules/app-shell/split-layout.ts). The
// pane loads and shows its active tab's page on its own – documents with
// their editor, databases, whiteboards and dashboards – under the frame's
// tab bar, framed as in the main frame (modules/documents/ui/page-chrome.tsx, #652):
// cover, icon and title, tags and properties, related pages, sub-pages,
// with the same icon and cover dialogs. It loads its page as the main frame
// does: a kept copy (modules/shared/swr-cache.ts, the same one the main frame keeps)
// shows at once and stays when the fresh one cannot be fetched – offline,
// or while the server restarts (#652). A divider resizes the two frames
// beside it with the pointer or the arrow keys (←/→ side by side, ↑/↓
// stacked), kept with the tabs' layout. modules/app-shell/ui/workspace-app.tsx keeps
// which page the second frame shows in the address (?split=<id>) and hides the frames on
// narrow screens. Loaded on demand with the first split view or page in
// the middle; the share's hook and the drop zones at the edges stay in the
// shell (modules/app-shell/ui/split-edge.tsx).
import { useSubscription, useLayoutSync } from "@/modules/ui/ui/effects";
import { cn } from "@/modules/ui/cn";
import dynamic from "@/modules/ui/ui/lazy-view";
import { PageCardDocument } from "@/modules/documents/ui/page-card-lazy";
import { ViewBoundary, loadView } from "@/modules/ui/ui/view-fallback";
import { useCallback, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, ApiError, isTransient, reportError } from "@/modules/ui/ui/ui";
import type { DatabaseData } from "@/modules/database-model/database-data";
import { PageBodyLoading, PageLoadingContent, pageLoadingLayoutClass } from "./page-skeleton";
import { pageSkeletonVariant } from "@/modules/app-shell/page-skeleton";
import { useOpenMode } from "@/modules/document-model/page-mode-client";
import { featureModules } from "@/modules/feature-modules/feature-modules-client";
import { PAGE_KIND_MODULE } from "@/modules/instance/feature-modules";
import { useSmallTextPages } from "@/modules/document-model/small-text-client";
import { CompactPageTitle, OfflinePending, PageCover, PageDiscovery, PageHeader, PageMetaBar, SubPages, pageContentClass, type Backlink } from "@/modules/documents/ui/page-chrome";
import { COMPACT_HEADER_CLASS, compactHeaderOn } from "@/modules/database-model/compact-header";
import { WhiteboardTitleCard } from "@/modules/whiteboards/ui/title-card";
import { boardFillsPage } from "@/modules/whiteboards/whiteboard-title-card";
import { PageIconPicker } from "@/modules/documents/ui/page-icon-picker";
import { appCache, pageKey, type CachePolicy, type PolicyData } from "@/modules/shared/swr-cache";
import { useUnlockWatch } from "@/modules/documents/ui/use-unlock-watch";
import { applyQueue, type QueuedChange } from "@/modules/offline/offline-queue";
import type { PageImage } from "@/modules/ui/page-appearance";
import { showsFullWidth } from "@/modules/document-model/page-width-pref";
import { pageLocationHash } from "@/modules/ui/page-location";
import type { WorkspaceTaxonomy } from "@/modules/document-model/page-properties";
import type { Page, Role, MemberProfile } from "@/modules/shared/types";
import type { AiStatus } from "@/modules/shared/features";
import { SPLIT_MAX, SPLIT_MIN, splitAtPointer, splitKeyValue, type SplitDirection, type SplitLimits } from "@/modules/app-shell/split-layout";
import type { z } from "zod";

const DocumentEditor = dynamic(() => loadView(() => import("@/modules/screens/ui/editor")), { ssr: false, loading: () => <PageBodyLoading variant="document" /> });
const DatabaseView = dynamic(() => loadView(() => import("@/modules/screens/ui/database-view")), { ssr: false, loading: () => <PageBodyLoading variant="database" /> });
const FolderView = dynamic(() => loadView(() => import("@/modules/folders/ui/folder-view")), { ssr: false });
const MediaTargetDialog = dynamic(() => loadView(() => import("./media-target-dialog").then((m) => ({ default: m.MediaTargetDialog }))), { ssr: false });
const DashboardView = dynamic(() => loadView(() => import("@/modules/home/ui/dashboard-view")), { ssr: false });
const NotebookView = dynamic(() => loadView(() => import("@/modules/notebooks/ui/notebook-view")), { ssr: false, loading: () => <PageBodyLoading variant="canvas" /> });
const CoverPicker = dynamic(() => loadView(() => import("@/modules/documents/ui/cover-picker").then((m) => ({ default: m.CoverPicker }))), { ssr: false });
const Whiteboard = dynamic(() => loadView(() => import("@/modules/whiteboards/ui/whiteboard")), { ssr: false, loading: () => <PageBodyLoading variant="whiteboard" /> });
const ProtectedLockScreen = dynamic(() => import("@/modules/page-locks/ui/protected-lock"), { ssr: false });
const JournalLockScreen = dynamic(() => import("@/modules/journal/ui/journal-parts").then((m) => m.JournalLockScreen), { ssr: false });

type PaneData = DatabaseData & {
  page: Page;
  role: Role;
  html: string;
  state: string | null;
  generation: string;
  whiteboard?: { state: string; generation: string };
  dashboard?: import("@/modules/home/ui/dashboard-view").DashboardPayload;
  folder?: { revision: string };
  notebook?: import("@/modules/notebooks/notebook").NotebookPayload;
  locked?: { journalId: string; canReset?: boolean; passkey?: boolean; appUnlock?: import("@/modules/auth/ui/app-unlock").AppUnlockInfo; protected?: import("@/modules/page-locks/ui/protected-lock").ProtectedLockInfo };
  journal?: unknown;
  properties?: import("@/modules/document-model/page-properties").PageMeta;
  propertiesCollapsed?: boolean | null;
  backlinks?: Backlink[];
  images?: PageImage[];
  encrypted?: unknown;
  protection?: { spaceId: string; rootId: string; until: number | null };
  journalUnlock?: { journalId: string; until: number };
};

// The editor's HTML is not needed here; one function, so the editor does not restart.
const ignoreHtml = () => {};

// A divider between two frames (#993: any two siblings of the split tree):
// `value` is the share in percent the first of them takes of the two,
// `container` their box together, `limits` keep each its minimum size.
// Double-click: `onReset` (all frames of that row or column the same size).
export function SplitDivider({
  value,
  onChange,
  onReset,
  container,
  direction = "side",
  limits: limitsOf,
  className,
  style,
}: {
  value: number;
  onChange: (value: number) => void;
  onReset?: () => void;
  container: () => { left: number; top: number; width: number; height: number } | null;
  direction?: SplitDirection;
  // The divider's limits in percent, or how to measure them when used.
  limits?: SplitLimits | (() => SplitLimits | undefined);
  className?: string;
  style?: React.CSSProperties;
}) {
  const t = useT();
  const dragging = useRef<number | null>(null);
  const stacked = direction === "stacked";
  const fallback = { min: SPLIT_MIN, max: SPLIT_MAX };
  const measure = (): SplitLimits => (limitsOf instanceof Function ? limitsOf() : limitsOf) ?? fallback;
  const limits = measure();
  return (
    <div
      className={`split-divider${stacked ? " stacked" : ""} ${cn("flex-[0_0_theme(--spacing-fixed-8)] touch-none", className)}`}
      style={style}
      role="separator"
      aria-orientation={stacked ? "horizontal" : "vertical"}
      aria-label={stacked ? t("Höhe der geteilten Ansicht", "Height of the split view") : t("Breite der geteilten Ansicht", "Width of the split view")}
      aria-valuenow={value}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      aria-valuetext={
        stacked
          ? t(`${value} % oben, ${100 - value} % unten`, `${value} % top, ${100 - value} % bottom`)
          : t(`${value} % links, ${100 - value} % rechts`, `${value} % left, ${100 - value} % right`)
      }
      tabIndex={0}
      onKeyDown={(e) => {
        const next = splitKeyValue(e.key, e.shiftKey, value, direction, measure());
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
        const box = container();
        const next = box ? splitAtPointer(box, e.clientX, e.clientY, direction, measure()) : null;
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
      onDoubleClick={() => (onReset ? onReset() : onChange(50))}
    />
  );
}

function reportPaneError(cause: unknown) {
  reportError(cause);
}

function backgroundReloadFailed(cause: unknown) {
  if (cause instanceof ApiError || isTransient(cause) || (cause instanceof Error && cause.name === "AbortError")) return;
  console.warn("Split pane refresh failed");
}

function kept(id: string, workspaceId: string) {
  const value = appCache().get<PaneData>(pageKey(id))?.value;
  return value && value.page.workspace_id === workspaceId ? value : null;
}

function paneRequests(initial: {
  pageId: string;
  data: PaneData | null;
  cachePolicy: (data: PaneData) => CachePolicy;
  onChanged: () => void;
}) {
  let current = initial;
  return {
    commit(next: typeof initial) { current = next; },
    pageId: () => current.pageId,
    shown: (id: string) => current.data?.page.id === id,
    keep(id: string, next: PaneData) {
      appCache().set(pageKey(id), next, { version: next.page.updated_at, policy: current.cachePolicy(next) });
    },
    changed: () => current.onChanged(),
  };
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
  panelId = "frame-panel-1",
}: {
  // The id of the frame's tab panel (its tab bar's tabs point to it).
  panelId?: string;
  pageId: string;
  userId: string;
  userName: string;
  demo: boolean;
  pages: Page[];
  members: (MemberProfile & { role?: Role })[];
  ai?: AiStatus;
  transcription: boolean;
  // The frame's tabs (modules/app-shell/ui/frame-tabs.tsx).
  tabBar?: React.ReactNode;
  // Shows the page in the main view instead (its tab moves there).
  onOpenMain: (id: string) => void;
  onOpenPage: (id: string) => void;
  taxonomy: WorkspaceTaxonomy | undefined;
  spaces: { id: string; name: string }[];
  recordParents: { pageId: string; rowId: string }[] | undefined;
  // "Volle Breite" for every page (modules/document-model/page-width-pref.ts).
  allPagesWide: boolean;
  // "Unterseite hinzufügen": the new-page dialog of the main frame.
  onAddSubPage: (parentId: string, spaceId: string) => void;
  // After a change made here: the main frame and the tree follow.
  onChanged: () => void;
  // Set to this frame's reload while it shows: the main frame's changes
  // reload it too (the same database open in both frames).
  reloadRef?: React.RefObject<(() => Promise<void>) | null>;
  // The kept copies are shared with the main frame: its workspace and how
  // a page may be kept there (modules/app-shell/ui/workspace-app.tsx).
  workspaceId: string;
  cachePolicy: (data: PolicyData) => CachePolicy;
  // Changes made offline that wait for the connection (modules/offline/offline-queue.ts).
  offlineQueue: { queue: QueuedChange[]; syncing: boolean };
  // "center": the page in the middle (#859, modules/app-shell/ui/center-page.tsx) –
  // the same page, inside its dialog instead of the right frame.
  variant?: "split" | "center";
}) {
  const t = useT();
  const smallTextPages = useSmallTextPages();
  // The page's kept copy (modules/shared/swr-cache.ts): the one the main frame keeps
  // too, so a page open there shows here at once, also without a server.
  const [data, setData] = useState<PaneData | null>(() => kept(pageId, workspaceId)),
    [failed, setFailed] = useState(false),
    [iconPicker, setIconPicker] = useState(false),
    [coverPicker, setCoverPicker] = useState(false),
    [, setStatus] = useState("Gespeichert");
  const pane = useRef(paneRequests({ pageId, data, cachePolicy, onChanged }));
  useLayoutSync(() => {
    pane.current.commit({ pageId, data, cachePolicy, onChanged });
  }, [pageId, data, cachePolicy, onChanged]);
  const reload = useCallback(async () => {
    const id = pane.current.pageId();
    try {
      const next = await api<PaneData>(`/api/pages/${id}`);
      if (pane.current.pageId() === id) {
        setData(next);
        setFailed(false);
        // The kept copy for the next visit, in either frame.
        pane.current.keep(id, next);
      }
    } catch (error) {
      if (pane.current.pageId() !== id) return;
      // Gone or no longer allowed: the kept copy goes too.
      if (error instanceof ApiError && [403, 404, 423].includes(error.status)) {
        appCache().delete(pageKey(id));
        setData(null);
        setFailed(true);
      }
      // Otherwise (offline, the server restarting) the copy shown stays,
      // as in the main frame (#332); without one the page is not available.
      else if (!pane.current.shown(id)) setFailed(true);
      throw error;
    }
  }, []);
  const [paneFor, setPaneFor] = useState({ pageId, workspaceId });
  if (paneFor.pageId !== pageId || paneFor.workspaceId !== workspaceId) {
    setPaneFor({ pageId, workspaceId });
    setData(kept(pageId, workspaceId));
    setFailed(false);
  }
  const loadPane = useCallback(async () => {
    const copy = kept(pageId, workspaceId);
    // With a kept copy showing, the failed fetch says nothing: the offline
    // icon in the top bar does (as in the main frame).
    await reload().catch((error) => reportError(error, { background: !!copy }));
  }, [pageId, workspaceId, reload]);
  useAbortableTask(loadPane, { onError: (error) => reportError(error) });
  // Databases and dashboards follow changes made elsewhere (documents sync live).
  useSubscription(() => {
    if (!data || data.page.kind === "document") return () => {};
    const timer = setInterval(() => {
      if (navigator.onLine && document.visibilityState === "visible") reload().catch(backgroundReloadFailed);
    }, 10000);
    return () => clearInterval(timer);
  }, [data, reload]);
  // Behind a protection or a journal PIN: closed as soon as the unlock
  // ends, as in the main frame.
  useUnlockWatch(data, reload);
  useSubscription(() => {
    if (!reloadRef) return () => {};
    reloadRef.current = reload;
    return () => {
      if (reloadRef.current === reload) reloadRef.current = null;
    };
  }, [reload, reloadRef]);
  const mutate = async (body: z.core.$loose["in"]) => {
    const result = await api("/api/command", body);
    await reload();
    pane.current.changed();
    return result;
  };
  // For the page's head (title, tags, properties): a refusal shows as a toast.
  const act = async (body: z.core.$loose["in"]) => {
    try {
      return await mutate(body);
    } catch (error) {
      reportError(error);
      return null;
    }
  };
  const page = data?.page || pages.find((p) => p.id === pageId);
  // Read-only while its kind is switched off for the instance (#386).
  const kindOff = !!data && featureModules().off.some((m) => m === (data.page.journal_date ? "journal" : PAGE_KIND_MODULE[data.page.kind]));
  // Documents open for reading as on the main frame (#938, modules/shared/page-mode.ts).
  const openMode = useOpenMode();
  const editable =
    !!data &&
    ["editor", "owner"].includes(data.role) &&
    !data.page.locked &&
    !(data.page.kind === "document" && openMode({ id: data.page.id, spaceId: data.page.space_id, offline: data.page.offline }) === "read") &&
    !kindOff;
  // A record or a page linking here: a record opens in the main frame (its
  // dialog), a page in this frame.
  const openHere = (id: string, rowId?: string) => {
    if (rowId) location.hash = pageLocationHash({ pageId: id, rowId });
    else onOpenPage(id);
  };
  // A whiteboard fills the frame, its head in a card over the board (#994).
  const boardFull = !!data && boardFillsPage(data.page, data);
  // "Kompakter Kopf" (#1078, modules/database-model/compact-header.ts): as in the main frame.
  const compactHead = !!data && !data.locked && compactHeaderOn(data.page, data.database?.settings);
  // The page's head, tags and properties, and the panels and sub-pages
  // below it: around the page's view, on a whiteboard in its title card.
  // The same actions as in the main frame: with "Cover hinzufügen" the
  // head has the same height there (#652).
  const pageHead = data && (
    <PageHeader
      key={data.page.id}
      page={data.page}
      readOnly={!editable}
      kindOff={kindOff}
      onIcon={editable ? () => setIconPicker(true) : undefined}
      onAddCover={editable && !data.encrypted ? () => setCoverPicker(true) : undefined}
      onTitle={(title, id) => act({ action: "page.update", pageId: id, patch: { title } })}
    />
  );
  const pageMeta = data && !data.locked && (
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
  );
  const pageFoot = data && (
    <>
      <PageDiscovery
        page={data.page}
        closed={!!data.locked || !!data.encrypted}
        editable={editable}
        backlinks={data.backlinks}
        onOpenRelated={openHere}
        onOpenMention={openHere}
        onOpenBacklink={(p) => openHere(p.id, p.rowId)}
        onLinked={() => { reload().then(() => pane.current.changed(), backgroundReloadFailed); }}
        onError={reportPaneError}
      />
      {data.page.kind !== "folder" && (
        <SubPages
          page={data.page}
          pages={pages}
          recordParents={recordParents}
          onOpen={(id) => onOpenPage(id)}
          onAdd={editable ? () => onAddSubPage(data.page.id, data.page.space_id) : undefined}
        />
      )}
    </>
  );
  let body: React.ReactNode;
  if (failed) body = <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Seite nicht verfügbar.", "Page not available.")}</div>;
  // While it loads: the page's layout in its kind's shape (#1354).
  else if (!data) body = null;
  // Locked (#950, a journal PIN): the lock screen, whatever the kind – a
  // locked database comes without its rows.
  else if (data.locked?.protected) body = <ProtectedLockScreen info={data.locked.protected} onUnlocked={reload} />;
  else if (data.locked) body = <JournalLockScreen journalId={data.locked.journalId} canReset={!!data.locked.canReset} passkey={!!data.locked.passkey} appUnlock={data.locked.appUnlock} onUnlocked={reload} />;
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
          personalTarget={{ pageId: data.page.id }}
          ai={ai}
          mutate={mutate}
          onError={reportPaneError}
          headTitle={
            compactHead ? (
              <CompactPageTitle
                page={data.page}
                readOnly={!editable}
                kindOff={kindOff}
                onTitle={(title, id) => act({ action: "page.update", pageId: id, patch: { title } })}
              />
            ) : undefined
          }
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
        PageCardDocument={PageCardDocument}
        pages={pages.map((p) => ({ id: p.id, title: p.title, icon: p.icon, kind: p.kind, journal_date: p.journal_date, aliases: p.aliases }))}
        members={members}
        workspaceId={data.page.workspace_id}
        onReload={reload}
        onError={reportPaneError}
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
        onError={reportPaneError}
      />
    );
  else if (data.page.kind === "folder" && data.folder && !data.encrypted)
    body = (
      <FolderView
        key={data.page.id}
        page={data.page}
        editable={editable}
        revision={data.folder.revision}
        spaces={spaces}
        pages={pages}
        onOpenPage={onOpenPage}
        renderTarget={(props) => <MediaTargetDialog {...props} spaces={spaces} pages={pages} />}
      />
    );
  else if (data.page.kind === "notebook" && data.notebook)
    body = <NotebookView key={data.page.id} pageId={data.page.id} userId={userId} title={data.page.title} notebook={data.notebook} workspaceId={data.page.workspace_id} editable={editable && !data.page.locked} onError={reportPaneError} />;
  // An end-to-end encrypted document or folder is decrypted only in the main view
  // (modules/screens/ui/encrypted-page.tsx): here the fallback below (#885).
  else if (data.page.kind === "document" && !data.locked && !data.journal && !data.encrypted)
    body = (
      <DocumentEditor
        key={`${data.page.id}-${data.generation}`}
        generation={data.generation}
        pageId={data.page.id}
        place={data.page}
        userId={userId}
        pages={pages}
        captionNumbers={!!data.page.caption_numbers}
        members={members}
        state={data.state}
        html={data.html}
        editable={editable}
        onStatus={setStatus}
        onError={reportPaneError}
        onHtml={ignoreHtml}
        transcription={transcription}
      />
    );
  else
    body = (
      <div className="split-unsupported justify-items-start gap-fixed-12">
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
      <div className={center ? "center-pane-scroll" : "split-pane-scroll"} {...(center ? {} : { id: panelId, role: "tabpanel" })}>
        {/* The same layout and classes as the main frame's page (#652). */}
        <div className={!data && !failed ? pageLoadingLayoutClass(pageSkeletonVariant(page?.kind)) : `page-layout${boardFull ? " board-full" : ""}`}>
          {!data && !failed ? (
            <PageLoadingContent
              page={page}
              fullWidth={showsFullWidth(page?.full_width, allPagesWide)}
              editable={!page || openMode({ id: page.id, spaceId: page.space_id, offline: page.offline }) !== "read"}
            />
          ) : !data ? (
            <article className="page-content">
              <ViewBoundary key={pageId}>{body}</ViewBoundary>
            </article>
          ) : (
            <article className={pageContentClass(data.page, { fullWidth: showsFullWidth(data.page.full_width, allPagesWide), smallText: smallTextPages.has(data.page.id), blockRoom: !!blockRoom, extra: `${boardFull ? "board-full" : ""} ${compactHead ? COMPACT_HEADER_CLASS : ""}`.trim() })}>
              {!boardFull && !compactHead && <PageCover page={data.page} images={data.images} onChange={editable ? () => setCoverPicker(true) : undefined} />}
              {!boardFull && !compactHead && pageHead}
              {!boardFull && !compactHead && pageMeta}
              <ViewBoundary key={pageId}>{body}</ViewBoundary>
              {!boardFull && pageFoot}
              {/* A whiteboard's head floats over the board (#994). */}
              {boardFull && <WhiteboardTitleCard head={pageHead} more={pageMeta} links={pageFoot} />}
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

// A screen of the app (start page, inbox, settings …) in the second frame:
// those show in the first frame only.
export function SplitUnsupported({
  tabBar,
  title,
  onOpenMain,
  stacked,
  panelId = "frame-panel-1",
}: {
  tabBar: React.ReactNode;
  title: string;
  onOpenMain: () => void;
  // The main frame stands above this one (else beside it).
  stacked?: boolean;
  panelId?: string;
}) {
  const t = useT();
  return (
    <section className="split-pane" aria-label={t(`Geteilte Ansicht: ${title}`, `Split view: ${title}`)}>
      {tabBar}
      <div className="split-pane-scroll" id={panelId} role="tabpanel">
        <div className="page-content split-unsupported justify-items-start gap-fixed-12">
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
