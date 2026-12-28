import { useCallback, useMemo, useState } from "react";
import { addCommentInHeader, commentsAboveText } from "@/modules/shared/page-layout-prefs";
import { goBack } from "@/modules/settings-kit/history-nav";
import { CommentHub } from "@/modules/comments/ui/comment-hub";
import { applyQueue } from "@/modules/offline/offline-queue";
import { isPendingPage, sendPendingNow } from "@/modules/ui/offline-pending";
import { OfflineFailedUploads, OfflinePageNotice } from "@/modules/offline/ui/offline-mark";
import { parsePageLocation, pageLocationHash } from "@/modules/ui/page-location";
import { BookNav, BookNext } from "@/modules/documents/ui/book-nav";
import { contextOf } from "@/modules/document-model/page-properties";
import { TemplateDraftBar } from "@/modules/templates/ui/template-draft-bar";
import { appCache, pageKey } from "@/modules/shared/swr-cache";
import { lastViewTypeOf } from "@/modules/ui/ui/skeleton";
import { PageMissing } from "@/modules/documents/ui/page-missing";
import { anyOf, byText, bySelector, jumpTo } from "@/modules/app-shell/jump";
import { PageCardDocument } from "@/modules/documents/ui/page-card-lazy";
import { PageCommentField } from "@/modules/comments/ui/page-comment-field";
import { PageCommentsInline } from "@/modules/comments/ui/page-comments-inline";
import { ViewBoundary } from "@/modules/ui/ui/view-fallback";
import { PageLoadingContent, pageLoadingLayoutClass } from "../page-skeleton";
import { pageSkeletonVariant, rememberPageVariant } from "../../page-skeleton";
import { localDay } from "@/modules/journal/ui/journal-day";
import { JournalDayNav } from "@/modules/journal/ui/journal-nav";
import { relativeTime } from "@/modules/ui/ui/format";
import { useSmallTextPages } from "@/modules/document-model/small-text-client";
import { CompactPageTitle, OfflinePending, PageCover, PageDiscovery, PageHeader, PageMetaBar, SubPages, pageContentClass } from "@/modules/documents/ui/page-chrome";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { EmptyPageStart } from "@/modules/documents/ui/empty-page-start";
import { COMPACT_HEADER_CLASS } from "@/modules/database-model/compact-header";
import { WhiteboardTitleCard } from "@/modules/whiteboards/ui/title-card";
import { htmlHasContent } from "@/modules/document-model/title-hint";
import { SinceVisitBanner } from "@/modules/documents/ui/page-activity";
import { JournalCompleted } from "@/modules/journal/ui/journal-completed";
import { EncryptedPage, EncryptedTitleInput } from "@/modules/screens/ui/encrypted-page";
import { showsFullWidth } from "@/modules/document-model/page-width-pref";
import { DocumentPreviewContext, type DocumentPreviewInfo } from "@/modules/documents/ui/document-preview";
import { DocumentEditor, DatabaseView, DashboardView, FolderView, MediaTargetDialog, NotebookView, WorkflowView, Whiteboard, AiSummaryPanel, JournalDayBar, JournalLockScreen, JournalView, ProtectedLockScreen } from "../lazy-views";
import { runWorkspaceAction } from "../background-tasks";
import { isOpenDatabase } from "../page-data";
import type { ShellModel } from "../shell-model";
export function PageScreen({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { addPageFlow, atRender, core, dialogs, env, journalDay, journalOpeners, navigation, newPageFlow, pageOpening, pageView, prefs, preload, treeDrag, treeUi, view } = shell;
  const { addPage, converting, dropFilesOnDatabase, emptyPageToDatabase } = addPageFlow;
  const { openTemplates } = newPageFlow;
  const { act, boot, busy, currentId: currentIdRef, data, localOpen, missingPage, mutate, notify, notifyError, offlineQueue, online, pageId, pageHtml, readHtml, refresh, refreshInBackground, revalidating, screen, setData, setPageId, setPageRows, setSince, since } = core;
  const { aiSummary, comments, epoch, setAiSummary, setComments, setCoverPicker, setIconPicker, setImportWizard, setInboxSort, setSourcePage } = dialogs;
  const { clock, locale, phone, saveStatus, setStatus, t } = env;
  // The page title, saved while one types (#1408, modules/documents/ui/title-save.ts).
  const saveTitle = useCallback((title: string, id: string) => act({ action: "page.update", pageId: id, patch: { title } }), [act]);
  // "Speichern …" while a title change waits; back to saved only from there,
  // so the editor's own state of the text is not covered.
  const titleState = useCallback(
    (state: "saving" | "saved" | "failed") => {
      if (state !== "saved") setStatus(state);
      else if (saveStatus.get() === "saving") setStatus("saved");
    },
    [setStatus, saveStatus],
  );
  const { ensureDraftDay, flushOfflineDay, rollJournal, setOfflineDayHtml } = journalDay;
  const { openJournalDate, openJournalToday } = journalOpeners;
  const { go } = navigation;
  const { openPage } = pageOpening;
  const { openedLocally } = atRender;
  const { kindOff, reading } = pageView;
  const { showCommentsPanel } = shell.sidePanels;
  const [commentsCompose, setCommentsCompose] = useState(0);
  const closeSource = useCallback(() => setSourcePage(null), [setSourcePage]);
  const editorDraft = useMemo((): { ensure: () => Promise<boolean>; journal?: boolean } | undefined => {
    if (!data) return undefined;
    if (openedLocally) return {
      ensure: async (): Promise<boolean> => {
        if (isPendingPage(data.page.id)) {
          sendPendingNow();
          throw new TypeError("Offline page not created yet");
        }
        return true;
      },
    };
    if (data.draft?.local) return {
      ensure: async (): Promise<boolean> => {
        if (await flushOfflineDay(data.page.id)) return false;
        throw new TypeError("Offline draft not created yet");
      },
      journal: true,
    };
    return data.draft ? { ensure: () => ensureDraftDay(data), journal: true } : undefined;
  }, [data, openedLocally, ensureDraftDay, flushOfflineDay]);
  const { allPagesWide, commentsAbove, commentsNoted, commentsReveal, commentsShown, titleRoute, uiAi } = prefs;
  const smallTextPages = useSmallTextPages();
  const { openingKind, openingPage } = preload;
  const openedId = data?.page.id;
  const openedKind = data?.page.kind;
  const rememberOpened = useCallback((node: HTMLElement | null) => {
    if (node && openedId && openedKind) rememberPageVariant(openedId, pageSkeletonVariant(openedKind));
  }, [openedId, openedKind]);
  const { dropOnDatabase } = treeDrag;
  const { revealJournalDays, setRevealJournalDays } = treeUi;
  const { activePages, blockRoom, boardFull, canCreate, compactHead, editable, pageLibrary, recordFull, recordView, setRecordView, sourceOpen, titledPages, treeIndex } = view;
  // The stored text while the editor's code loads (modules/documents/ui/document-preview.tsx).
  const storedText = data && data.page.kind === "document" && !data.encrypted && !data.locked ? data.html || "" : null;
  const documentPreview = useMemo((): DocumentPreviewInfo => (storedText === null ? null : { html: storedText, editable }), [storedText, editable]);
  const convert = useLiveRef(emptyPageToDatabase);
  const canConvert = !!emptyPageToDatabase;
  const emptyPage = canCreate && data && !data.draft && !data.journalDay && !data.templateDraft &&
    !data.page.locked && !recordFull && !boot.spaces.find((sp) => sp.id === data.page.space_id)?.encrypt_titles &&
    !activePages.some((p) => p.parent_id === data.page.id) ? data.page : null;
  const emptyStart = useMemo(() => emptyPage ? (
    <EmptyPageStart
      busy={converting}
      onDatabase={canConvert ? (type, name) => {
        const create = convert.current;
        if (create) runWorkspaceAction(create(emptyPage, type, name));
      } : undefined}
      onTemplates={openTemplates}
      onImport={() => setImportWizard(true)}
    />
  ) : undefined, [emptyPage, converting, canConvert, convert, openTemplates, setImportWizard]);
  // The panels below the page ("Verwandte Seiten", mentions, "Verlinkt
  // von") and its sub-pages: below the page, on a whiteboard in its title
  // card (#994).
  const pageFoot =
    screen === "page" && data ? (
      <>
        {/* While a record of this database is open its own panels show; the page's wait until it closes (no requests for what the dialog covers). */}
        {!recordView && !data.offlineNew && !(data.page.kind === "database" && typeof location !== "undefined" && parsePageLocation(location.hash)?.rowId) && (
          <PageDiscovery
            page={data.page}
            closed={!!data.locked || !!data.encrypted}
            editable={editable}
            backlinks={data.backlinks}
            onOpenMention={(id, rowId) => {
              // Where the title is mentioned flashes on arrival.
              jumpTo({ pageId: id, rowId }, byText(data.page.title));
              if (rowId) location.hash = pageLocationHash({ pageId: id, rowId });
              else runWorkspaceAction(openPage(id));
            }}
            onOpenBacklink={(p) => {
              // The block linking here flashes on arrival.
              jumpTo(
                { pageId: p.id, rowId: p.rowId },
                anyOf(
                  bySelector(`a[href*="page=${CSS.escape(data.page.id)}"]`),
                  bySelector(`[data-link-card*="page=${CSS.escape(data.page.id)}"]`),
                ),
              );
              if (p.rowId) location.hash = pageLocationHash({ pageId: p.id, rowId: p.rowId });
              else runWorkspaceAction(openPage(p.id));
            }}
            onLinked={refreshInBackground}
            onError={notifyError}
          />
        )}
        {/* A folder lists the pages below it itself (#1658). */}
        {data.page.kind !== "folder" && (
          <SubPages
            page={data.page}
            pages={activePages}
            recordParents={boot.recordParents}
            onOpen={(id) => runWorkspaceAction(openPage(id))}
            onAdd={editable ? () => addPage("document", data.page.id, data.page.space_id) : undefined}
          />
        )}
      </>
    ) : null;
  return (
    <>
      {screen === "page" && (busy || !data) ? (
        busy ? (
          <div className={pageLoadingLayoutClass(pageSkeletonVariant(openingKind))}>
            <PageLoadingContent
              page={openingPage}
              fullWidth={showsFullWidth(openingPage?.full_width, allPagesWide)}
              smallText={!!openingPage && smallTextPages.has(openingPage.id)}
              editable={!!openingPage && !reading && !openingPage.locked}
              view={lastViewTypeOf(pageId)}
            />
          </div>
        ) : missingPage && missingPage.id === pageId ? (
          <PageMissing
            status={missingPage.status}
            onHome={() => go("home")}
            // The place before, if this tab has one; otherwise the start page.
            onBack={() => {
              if (!goBack()) go("home");
            }}
          />
        ) : (
          <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Seite nicht verfügbar.", "Page not available.")}</div>
        )
      ) : (
        screen === "page" &&
        data && (
          <div className={`page-layout ${comments && commentsShown && !recordFull && !commentsAbove ? "with-comments" : ""}${boardFull ? " board-full" : ""}`}>
            <article
              ref={rememberOpened}
              data-revalidating={revalidating ? "true" : undefined}
              className={pageContentClass(data.page, { fullWidth: showsFullWidth(data.page.full_width, allPagesWide), smallText: smallTextPages.has(data.page.id), blockRoom, extra: `${recordFull ? "record-full-page" : ""} ${data.journalDay ? "journal-day-page" : ""} ${boardFull ? "board-full" : ""} ${compactHead ? COMPACT_HEADER_CLASS : ""}`.trim() })}
            >
              {/* A record as a page of its own (#231): only the record. */}
              {!recordFull && (<>
              {/* A draft of a saved page template (#461): save it into the template or discard it. */}
              {data.templateDraft && (
                <TemplateDraftBar
                  key={data.page.id}
                  draft={data.templateDraft}
                  placeholders={
                    data.page.kind === "document"
                      ? contextOf(boot.taxonomy?.properties ?? [], data.page.space_id).map((p) => ({ id: p.id, name: p.name, type: p.type, options: p.options }))
                      : undefined
                  }
                  pageId={data.page.id}
                  workspaceId={boot.workspace.id}
                  onError={notifyError}
                  onDone={(outcome) => {
                    appCache().delete(pageKey(data.page.id));
                    currentIdRef.current = null;
                    go("home");
                    setPageId(null);
                    setData(null);
                    notify(outcome === "saved" ? t("Vorlage gespeichert", "Template saved") : t("Entwurf verworfen", "Draft discarded"));
                    refreshInBackground();
                  }}
                />
              )}
              {!boardFull && !compactHead && <PageCover page={data.page} images={data.images} onChange={editable ? () => setCoverPicker(true) : undefined} />}
              {/* A page of a library (#329): its book and the next page to read. */}
              {pageLibrary && <BookNav space={pageLibrary} pages={activePages} pageId={data.page.id} />}
              {data.journalDay && !data.locked && (
                // A day page: previous and next entry, today, a month picker (#49).
                <JournalDayNav
                  date={data.journalDay.date}
                  today={localDay()}
                  days={(treeIndex.get(data.journalDay.journalId) || []).filter((p) => p.journal_date)}
                  onOpen={(id) => runWorkspaceAction(openPage(id))}
                  onToday={() => runWorkspaceAction(openJournalToday(data.journalDay!.journalId))}
                  onCreate={editable && canCreate ? (date) => runWorkspaceAction(openJournalDate(data.journalDay!.journalId, date)) : undefined}
                />
              )}
              {/* "Seitensymbol" (#214, app/page-icon-inline.css): the large
                  icon above the title, or small on the title's first line.
                  A whiteboard has them in its title card (#994). */}
              {!boardFull && (<>
              {/* "Kompakter Kopf" (#1078): the title goes into the view
                  tabs' row (headTitle below); icon, cover and properties
                  stay hidden. */}
              {!compactHead && <PageHeader
                page={data.page}
                readOnly={!editable || !!data.draft}
                kindOff={kindOff}
                onIcon={editable && !data.draft ? () => setIconPicker(true) : undefined}
                onAddCover={editable && !data.encrypted && !data.draft && !data.offlineNew ? () => setCoverPicker(true) : undefined}
                onAddComment={
                  commentsShown && !data.encrypted && !data.draft && !data.offlineNew && !recordFull
                    ? !commentsAbove
                      ? showCommentsPanel
                      : addCommentInHeader(commentsAboveText(data.comments || []).length, true)
                        ? () => setCommentsCompose((n) => n + 1)
                        : undefined
                    : undefined
                }
                onTitle={saveTitle}
                onTitleState={titleState}
                aiTitle={
                  data.page.kind === "document" && !data.locked && !data.encrypted && titleRoute.availability === "ok"
                    ? { route: titleRoute, hasContent: htmlHasContent(data.html || "") }
                    : undefined
                }
                title={
                  data.encrypted?.encryptTitles ? (
                    <EncryptedTitleInput
                      page={data.page}
                      title={titledPages.find((p) => p.id === data.page.id)?.title ?? ""}
                      editable={editable}
                      onSave={(cipher) => act({ action: "e2ee.title", pageId: data.page.id, cipher })}
                      onError={(message) => notifyError(new Error(message))}
                    />
                  ) : undefined
                }
              />}
              {data.offlineNew ? (
                localOpen && (
                  <OfflinePageNotice
                    state={localOpen.state}
                    reason={localOpen.reason}
                    syncing={offlineQueue.syncing}
                    online={online}
                    kind={data.page.kind}
                    html={readHtml}
                    onRetry={() => offlineQueue.retry(data.page.id)}
                    onDiscard={() => {
                      offlineQueue.discard(data.page.id);
                      currentIdRef.current = null;
                      go("home");
                      setPageId(null);
                    }}
                  />
                )
              ) : data.draft ? (
                <p className="journal-draft-hint m-[0_0_theme(--spacing-fixed-14)] p-[theme(--spacing-fixed-9)_theme(--spacing-fixed-12)] text-secondary-text [font-size:var(--text-md)] [line-height:1.45]" role="note">
                  {data.draft.local
                    ? t(
                        "Du bist offline: Was du hier schreibst, bleibt auf diesem Gerät und kommt in die Seite des Tages, sobald die Verbindung zurück ist.",
                        "You're offline: what you write here stays on this device and goes into the day's page as soon as the connection is back.",
                      )
                    : t(
                        "Noch nicht gespeichert: Die Seite für heute wird erstellt, sobald du etwas schreibst, eine Aufgabe abhakst, einen Wert einträgst oder eine Datei hinzufügst.",
                        "Not saved yet: today's page is created as soon as you write something, tick a task, enter a value or add a file.",
                      )}
                </p>
              ) : (
                <>
                  {/* Review, tags and properties (#70). */}
                  {!compactHead && <PageMetaBar page={data.page} taxonomy={boot.taxonomy} meta={data.properties} collapsedChoice={data.propertiesCollapsed} members={boot.members} editable={editable} act={act} spaces={boot.spaces} userId={boot.user.id} />}
                  {/* "Seitenkommentare: über dem Text" (#1282). */}
                  {commentsAbove && commentsShown && !data.encrypted && (
                    <PageCommentsInline
                      key={data.page.id}
                      pageId={data.page.id}
                      comments={data.comments}
                      textComments={data.page.kind === "document"}
                      canResolve={data.role !== "viewer"}
                      userId={boot.user.id}
                      act={act}
                      time={(value) => relativeTime(value, clock, locale)}
                      reveal={commentsReveal}
                      revealed={commentsNoted === data.page.id}
                      userName={boot.user.name}
                      compose={commentsCompose}
                      headerAction={!compactHead}
                    />
                  )}
                </>
              )}
              </>)}
              {since?.pageId === data.page.id && since.value && (
                <SinceVisitBanner
                  since={since.value}
                  onDismiss={() =>
                    setSince({ pageId: data.page.id, value: null })
                  }
                />
              )}
              </>)}
              <OfflineFailedUploads
                failed={offlineQueue.failed.filter((f) => f.change.kind === "upload" && f.change.pageId === data.page.id && !f.cause)}
                onRetry={(fileId) => offlineQueue.retry(fileId)}
                onDiscard={(fileId) => offlineQueue.discardFile(fileId)}
              />
              {/* A part that fails (offline, not in the copy) shows a
                  message instead of taking the app down (#47). */}
              <ViewBoundary key={`view-${data.page.id}`}>
              {/* The lock screens first: a locked page of any kind –
                  a database too – comes without its content (#950). */}
              {data.locked?.protected ? (
                <ProtectedLockScreen info={data.locked.protected} onUnlocked={refresh} />
              ) : data.locked ? (
                <JournalLockScreen
                  journalId={data.locked.journalId}
                  canReset={!!data.locked.canReset}
                  passkey={!!data.locked.passkey}
                  appUnlock={data.locked.appUnlock}
                  onUnlocked={refresh}
                />
              ) : isOpenDatabase(data) ? (
                <>
                  {!recordFull && (
                    <OfflinePending
                      count={offlineQueue.queue.filter((c) => c.pageId === data.page.id && c.kind !== "page" && c.kind !== "upload").length}
                      syncing={offlineQueue.syncing}
                    />
                  )}
                  <DatabaseView
                    key={data.page.id}
                    routeNavigation
                    page={data.page}
                    userId={boot.user.id}
                    onRefresh={refresh}
                    data={{
                      ...data,
                      rows: applyQueue(
                        data.rows,
                        offlineQueue.queue,
                        data.page.id,
                        { fields: data.database.fields, creator: boot.user.id },
                      ),
                    }}
                    members={boot.members}
                    pages={activePages}
                    editable={editable}
                    personalTarget={{ pageId: data.page.id }}
                    ai={uiAi}
                    favoriteRows={boot.favoriteRows}
                    mutate={mutate}
                    onError={notifyError}
                    onRecordView={setRecordView}
                    onPageDrop={phone ? undefined : (source) => dropOnDatabase(source, data.page.id)}
                    onFilesDrop={phone ? undefined : (dropped) => dropFilesOnDatabase(dropped, data.page)}
                    onFilesPick={(files) => dropFilesOnDatabase(files.map((file) => ({ file })), data.page)}
                    onSortInbox={boot.captureInbox?.pageId === data.page.id ? () => setInboxSort(data.page.id) : undefined}
                    onRows={(update) => setPageRows(data.page.id, update)}
                    headTitle={
                      compactHead ? (
                        <CompactPageTitle
                          page={data.page}
                          readOnly={!editable}
                          kindOff={kindOff}
                          onTitle={saveTitle}
                          onTitleState={titleState}
                          title={
                            data.encrypted?.encryptTitles ? (
                              <EncryptedTitleInput
                                page={data.page}
                                title={titledPages.find((p) => p.id === data.page.id)?.title ?? ""}
                                editable={editable}
                                onSave={(cipher) => act({ action: "e2ee.title", pageId: data.page.id, cipher })}
                                onError={(message) => notifyError(new Error(message))}
                              />
                            ) : undefined
                          }
                        />
                      ) : undefined
                    }
                  />
                </>
              ) : data.page.kind === "journal" && data.journal ? (
                <JournalView
                  pageId={data.page.id}
                  workspaceId={data.page.workspace_id}
                  spaceId={data.page.space_id}
                  days={data.journal.days}
                  settings={data.journal.settings}
                  editable={editable}
                  onOpen={(id) => runWorkspaceAction(openPage(id))}
                  onCreateDay={canCreate ? (date) => runWorkspaceAction(openJournalDate(data.page.id, date)) : undefined}
                  onRoll={rollJournal}
                  onToday={() => runWorkspaceAction(openJournalToday(data.page.id))}
                  revealDays={revealJournalDays === data.page.id}
                  onRevealed={() => setRevealJournalDays(null)}
                  onChanged={refresh}
                  onError={notifyError}
                />
              ) : data.page.kind === "notebook" && data.notebook ? (
                <NotebookView key={data.page.id} pageId={data.page.id} userId={boot.user.id} title={data.page.title} notebook={data.notebook} workspaceId={data.page.workspace_id} editable={editable && !data.page.locked} onError={(message) => notifyError(message)} />
              ) : data.page.kind === "dashboard" && data.dashboard ? (
                <DashboardView key={data.page.id} pageId={data.page.id} dashboard={data.dashboard} editable={editable} userId={boot.user.id} members={boot.members} pages={activePages} onRefresh={refresh} onError={notifyError} />
              ) : data.page.kind === "folder" && data.folder && data.encrypted ? (
                <EncryptedPage
                  key={data.page.id}
                  userId={boot.user.id}
                  page={data.page}
                  spaceId={data.encrypted.spaceId}
                  title={titledPages.find((p) => p.id === data.page.id)?.title ?? data.page.title}
                  editable={editable}
                  folder={{
                    revision: data.folder.revision,
                    spaces: boot.spaces,
                    pages: activePages,
                    onOpenPage: (id) => runWorkspaceAction(openPage(id)),
                    onAddFolder: canCreate ? () => addPage("folder", data.page.id, data.page.space_id) : undefined,
                  }}
                  onStatus={setStatus}
                  onError={(message) => notifyError(new Error(message))}
                />
              ) : data.page.kind === "folder" && data.folder ? (
                <FolderView
                  key={data.page.id}
                  page={data.page}
                  editable={editable}
                  revision={data.folder.revision}
                  spaces={boot.spaces}
                  pages={activePages}
                  onOpenPage={(id) => runWorkspaceAction(openPage(id))}
                  onAddFolder={canCreate ? () => addPage("folder", data.page.id, data.page.space_id) : undefined}
                  renderTarget={(props) => <MediaTargetDialog {...props} spaces={boot.spaces} pages={activePages} />}
                />
              ) : data.page.kind === "workflow" && data.workflow ? (
                <WorkflowView
                  key={`${data.page.id}-${data.workflow.draft?.generation || ""}`}
                  pageId={data.page.id}
                  workspaceId={data.page.workspace_id}
                  workflow={data.workflow}
                  editable={editable && !data.page.locked}
                  pages={activePages.map((p) => ({ id: p.id, title: p.title, kind: p.kind, icon: p.icon, space_id: p.space_id, parent_id: p.parent_id }))}
                  spaces={boot.spaces.map((s) => ({ id: s.id, name: s.name }))}
                  members={[boot.user, ...boot.members.filter((m) => m.id !== boot.user.id)].map((m) => ({ id: m.id, name: m.name }))}
                  me={{ id: boot.user.id, name: boot.user.name }}
                  onReload={refresh}
                  onError={notifyError}
                />
              ) : data.page.kind === "whiteboard" && data.whiteboard ? (
                <Whiteboard
                  key={`${data.page.id}-${data.whiteboard.generation}`}
                  pageId={data.page.id}
                  state={data.whiteboard.state}
                  generation={data.whiteboard.generation}
                  editable={editable}
                  PageCardDocument={PageCardDocument}
                  pages={activePages.map((p) => ({
                    id: p.id,
                    title: p.title,
                    icon: p.icon,
                    kind: p.kind,
                    journal_date: p.journal_date,
                    aliases: p.aliases,
                  }))}
                  members={boot.members}
                  workspaceId={data.page.workspace_id}
                  onReload={refresh}
                  onError={notifyError}
                  onOpenPage={(id) => runWorkspaceAction(openPage(id))}
                  userId={boot.user.id}
                  userName={boot.user.name}
                  demo={!!boot.user.demo}
                />
              ) : (
                <>
                {data.journalDay && (
                  <JournalDayBar
                    key={data.page.id}
                    pageId={data.page.id}
                    ensure={data.draft ? () => ensureDraftDay(data) : undefined}
                    trackers={data.journalDay.trackers}
                    entry={data.journalDay.entry}
                    options={data.journalDay.options}
                    editable={editable}
                    onError={notifyError}
                  />
                )}
                {data.encrypted ? (
                  <EncryptedPage
                    key={data.page.id}
                    userId={boot.user.id}
                    page={data.page}
                    spaceId={data.encrypted.spaceId}
                    title={titledPages.find((p) => p.id === data.page.id)?.title ?? data.page.title}
                    editable={editable}
                    onStatus={setStatus}
                    onError={(message) => notifyError(new Error(message))}
                  />
                ) : (
                <DocumentPreviewContext value={documentPreview}>
                <DocumentEditor
                  key={`${data.page.id}-${data.generation}-${epoch}`}
                  draft={editorDraft}
                  templateDraft={!!data.templateDraft}
                  generation={data.generation}
                  pageId={data.page.id}
                  place={data.page}
                  userId={boot.user.id}
                  pages={activePages}
                  members={boot.members}
                  state={data.state}
                  captionNumbers={!!data.page.caption_numbers}
                  html={data.html}
                  editable={editable}
                  onStatus={setStatus}
                  onError={notifyError}
                  onHtml={data.draft?.local ? setOfflineDayHtml : pageHtml}
                  transcription={!!boot.instance?.transcription}
                  source={sourceOpen}
                  sourceNotice={
                    data.page.locked
                      ? t("Die Seite ist schreibgeschützt. Zum Bearbeiten den Schreibschutz im Seitenmenü aufheben.", "The page is read-only. Switch that off in the page menu to edit.")
                      : reading
                        ? t("Im Lesemodus lässt sich der Text nur ansehen.", "In reading mode the text can only be viewed.")
                        : undefined
                  }
                  onSourceClose={closeSource}
                  emptyStart={emptyStart}
                  readOnlyHint={
                    reading
                      ? t("Im Lesemodus nicht änderbar", "Cannot be changed in reading mode")
                      : data.page.locked
                        ? t("Die Seite ist schreibgeschützt", "The page is read-only")
                        : undefined
                  }
                />
                </DocumentPreviewContext>
                )}
                {data.journalDay && data.journalDay.options?.completed !== false && (
                  <JournalCompleted key={`completed-${data.page.id}`} pageId={data.page.id} journalId={data.journalDay.journalId} />
                )}
                </>
              )}
              </ViewBoundary>
              {/* A whiteboard's head floats over the board (#994). */}
              {boardFull && (
                <WhiteboardTitleCard
                  head={
                    <PageHeader
                      page={data.page}
                      readOnly={!editable}
                      kindOff={kindOff}
                      onIcon={editable ? () => setIconPicker(true) : undefined}
                      onTitle={saveTitle}
                      onTitleState={titleState}
                    />
                  }
                  more={<PageMetaBar page={data.page} taxonomy={boot.taxonomy} meta={data.properties} collapsedChoice={data.propertiesCollapsed} members={boot.members} editable={editable} act={act} spaces={boot.spaces} userId={boot.user.id} />}
                  links={pageFoot}
                />
              )}
              {pageLibrary && !data.draft && !recordFull && <BookNext space={pageLibrary} pages={activePages} pageId={data.page.id} />}
              {!data.draft && !recordFull && !boardFull && pageFoot}
            </article>
            {aiSummary?.pageId === data.page.id && !comments && (
              <AiSummaryPanel target={aiSummary} onClose={() => setAiSummary(null)} />
            )}
            {comments && commentsShown && !recordFull && !commentsAbove && (
              <aside className="comments-panel" aria-label={t("Kommentare", "Comments")}>
                <CommentHub
                  key={data.page.id}
                  pageId={data.page.id}
                  comments={data.comments}
                  textComments={data.page.kind === "document"}
                  canResolve={data.role !== "viewer"}
                  userId={boot.user.id}
                  act={act}
                  time={(value) => relativeTime(value, clock, locale)}
                  onClose={() => setComments(false)}
                  author={{ id: boot.user.id, name: boot.user.name }}
                  following={data.following}
                  onFollow={(follow) => runWorkspaceAction(act({ action: "page.follow", pageId: data.page.id, follow }))}
                />
                {/* Formatted, with attachments and page mentions (#450). */}
                <PageCommentField pageId={data.page.id} act={act} author={{ id: boot.user.id, name: boot.user.name }} placeholder={t("Kommentar hinzufügen …", "Add a comment …")} />
              </aside>
            )}
          </div>
        )
      )}
    </>
  );
}
