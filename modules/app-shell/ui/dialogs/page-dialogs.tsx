import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { OfflineConflicts } from "@/modules/offline/ui/offline-queue";
import { PageIconPicker } from "@/modules/documents/ui/page-icon-picker";
import { VersionChanges } from "@/modules/documents/ui/version-changes";
import { LinkPreview } from "@/modules/documents/ui/link-preview";
import { Toaster } from "@/modules/ui/ui/toast";
import { importLimitOf } from "@/modules/import-export/import-limit";
import { MobileTabBar } from "../mobile-tab-bar";
import { useMailUnread } from "@/modules/mail/mail-unread";
import { HideKeyboardButton } from "../hide-keyboard-button";
import { MetaResolveDialog, moveIntro } from "@/modules/documents/ui/meta-scope";
import { FilePageUploadDialog } from "@/modules/files/ui/file-page-uploads";
import { FileVersionsHost } from "@/modules/file-versions/ui/file-versions";
import { EncryptedTransfersHost } from "@/modules/encrypted-folders/ui/encrypted-transfers-host";
import { E2eeSetupDialog, E2eeUnlockDialog, EncryptedSpaceMembers } from "@/modules/auth/ui/e2ee";
import { formatDateTime } from "@/modules/ui/clock";
import { MovePageDialog, PageExportDialog, CollectionEditor, WorkspaceWizard, ImportWizard, StudyAnkiImport, ItemQrDialog, InboxSort, PageReminderDialog, SheetDatabaseUpload, CoverPicker, FolderDrop, ShareDialog, VocabularyHost, ReadOnlyDocument } from "../lazy-views";
import { runWorkspaceAction } from "../background-tasks";
import { SaveTemplateDialog } from "../templates/save-template-dialog";
import { TemplateGallery } from "../templates/template-gallery";
import { VersionHistoryDialog } from "../version-history-dialog";
import { NewSpaceDialog } from "../new-space-dialog";
import { PageContextMenu } from "../page-context-menu";
import type { ShellModel } from "../shell-model";
export function PageDialogs({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { atRender, addPageFlow, addressNav, core, dialogs, env, frames, journalOpeners, navigation, newPageDraft, newPageFlow, pageOpening, pageSelection, pageView, paletteHandle, paneChrome, places, prefs, selection, sidebarModel, sidebarTabState, spaceTree, treeBranchState, treeUi, view } = shell;
  const { addPage, currentSpaceId, downloadFolder, filePages, filePagesCreated, fileUploadDialog, folderDrop, folderTrees, liveSpaces, newPageFromNavigation, pickFilePages, setFileUploadDialog, setFolderDrop, setSheetDatabases, sheetDatabases } = addPageFlow;
  const { leaveDeleted, switchWorkspace } = addressNav;
  const { act, boot, data, html, mutate, notify, notifyError, offlineQueue, online, pageId, refresh, refreshInBackground, screen } = core;
  const { ankiImport, coverPicker, e2eeDialog, encryptTitles, encryptedSpace, focusMode, history, iconPicker, importWizard, inboxSort, move, newSpace, newWorkspace, pageExport, pageQr, privateSpace, reminderFor, setAnkiImport, setCoverPicker, setE2eeDialog, setEncryptTitles, setEncryptedSpace, setEpoch, setHistory, setIconPicker, setImportWizard, setInboxSort, setMove, setNewSpace, setNewWorkspace, setPageExport, setPageQr, setPrivateSpace, setReminderFor, setShare, setSpaceColor, setSpaceIcon, setSpaceKeys, setSpaceManager, setSpaceName, setComments, setTemplateName, setTemplateTitle, setVersionChanges, share, shareMounted, spaceColor, spaceIcon, spaceKeys, spaceName, templateName, templateTitle, versionChanges } = dialogs;
  const { sheetMenus, t } = env;
  // Unread mail in the inboxes, once the mail client is unlocked (modules/mail/mail-unread.ts).
  const mailUnread = useMailUnread();
  const { setMobile, tabs, wide } = frames;
  const { openJournalToday, todayFavoriteLabel, toggleTodayFavorite } = journalOpeners;
  const { go, openCollection, openPageAs, openSplit } = navigation;
  const { setCreate, setTemplates, setTemplatesFor, templates, templatesFor } = newPageDraft;
  const { newPageFromTemplate, privateTemplate, savedTemplateCount, setGalleryCategory, setPrivateTemplate, setSavedTemplateCount, setTemplateScope, setTemplateSpaceRefs, shownCategory, templateScope, templateSpaceRefs } = newPageFlow;
  const { openPage } = pageOpening;
  const { bulkPages, pagesLabel, selectionMenuItems, tooManyPages } = pageSelection;
  const { kindOff, mayEdit } = pageView;
  const { openSearch } = paletteHandle;
  const { keyboardOpen } = paneChrome;
  const { collectionDraft, setCollectionDraft } = places;
  const { allPagesWide, commentsShown, zone } = prefs;
  const { bulkBusy, metaMove, selectedPages, setBulkAsRecords, setBulkDialog, setBulkTarget, setMetaMove } = selection;
  const { unreadNotifications } = sidebarModel;
  const { chatShown } = sidebarTabState;
  const { subspaceMenuView } = spaceTree;
  const { hasSubPages, setTreeBranch } = treeBranchState;
  const { branchId } = atRender;
  const { pageMenu, setPageMenu, subspaceMenu } = treeUi;
  const { activePages, canCreate, e2eeState, editable, shareSpace, titledPages } = view;
  return (
    <>
      <OfflineConflicts
        conflicts={offlineQueue.conflicts}
        fields={(pid) =>
          data?.page.id === pid ? data.database?.fields || [] : []
        }
        row={(pid, id) => {
          if (data?.page.id !== pid) return undefined;
          if (!data.rows) throw new TypeError("Missing rows for an offline record conflict");
          return data.rows.find((r) => r.id === id);
        }}
        resolve={offlineQueue.resolve}
      />
      {(share || shareMounted) && (
      <ShareDialog
        open={share}
        onClose={() => setShare(false)}
        page={data?.page ?? null}
        role={data?.role ?? "viewer"}
        // Reading mode is only a view: it doesn't stop sharing (#524).
        editable={mayEdit}
        blockedBy={
          !data || mayEdit ? null : kindOff ? "module" : data.page.locked && ["editor", "owner"].includes(data.role) ? "locked" : "rights"
        }
        shareLinks={data?.shareLinks}
        publication={data?.publication}
        workspaceId={boot.workspace.id}
        me={boot.user}
        members={boot.members.filter((m) => m.id !== boot.user.id)}
        space={shareSpace}
        spaceMembers={shareSpace?.visibility === "team" && !boot.workspace.guest ? boot.members.filter((m) => !m.guest).length : null}
        onManageSpace={
          shareSpace && (boot.workspace.role === "owner" || (canCreate && shareSpace.owner_id === boot.user.id))
            ? () => {
                setShare(false);
                setSpaceManager({ space: shareSpace });
              }
            : undefined
        }
        act={act}
        onChanged={refreshInBackground}
        onError={notifyError}
      />
      )}
      <VersionHistoryDialog
        history={history}
        setHistory={setHistory}
        t={t}
        data={data}
        act={act}
        pageId={pageId}
        setVersionChanges={setVersionChanges}
        editable={editable}
        setEpoch={setEpoch}
        notify={notify}
        zone={zone ?? undefined}
      />
      <LinkPreview members={boot.members} />
      {boot.vocabulary && <VocabularyHost Document={ReadOnlyDocument} />}
      {versionChanges && data && (
        <VersionChanges
          pageId={data.page.id}
          editable={editable && data.page.kind === "document"}
          snapshotId={versionChanges.id}
          label={versionChanges.label}
          versions={data.snapshots.map((s) => ({
            id: s.id,
            label: formatDateTime(new Date(s.created_at + "Z"), LOCALE_TAG),
          }))}
          onClose={() => {
            setVersionChanges(null);
            setHistory(true);
          }}
        />
      )}
      <PageIconPicker open={iconPicker} page={data?.page} images={data?.images || []} onClose={() => setIconPicker(false)} act={act} />
      {coverPicker && data && (
        <CoverPicker
          key={data.page.id}
          page={data.page}
          images={data.images || []}
          removeImage={(fileId) => mutate({ action: "file.delete", fileIds: [fileId], unusedOnly: true })}
          onClose={() => setCoverPicker(false)}
          onSave={async (appearance, base) =>
            !!(await mutate({
              action: "page.update",
              pageId: data.page.id,
              coverBase: base,
              patch: {
                cover: appearance.cover,
                cover_position: appearance.coverPosition,
              },
            }))
          }
        />
      )}
      <E2eeSetupDialog open={e2eeDialog === "setup"} onClose={() => setE2eeDialog(null)} />
      <E2eeUnlockDialog open={e2eeDialog === "unlock"} onClose={() => setE2eeDialog(null)} />
      {collectionDraft && (
        <CollectionEditor
          boot={boot}
          draft={collectionDraft}
          act={act}
          onClose={() => setCollectionDraft(null)}
          onSaved={(id) => {
            setCollectionDraft(null);
            openCollection(id);
          }}
        />
      )}
      {spaceKeys && (
        <EncryptedSpaceMembers spaceId={spaceKeys} userId={boot.user.id} open onClose={() => setSpaceKeys(null)} onChanged={refreshInBackground} />
      )}
      {importWizard && (
        <ImportWizard
          workspace={{ id: boot.workspace.id, name: boot.workspace.name }}
          spaces={liveSpaces.filter((sp) => !sp.encrypted && !sp.encrypt_titles)}
          pages={boot.pages}
          spaceId={currentSpaceId}
          canWrite={boot.workspace.role !== "viewer"}
          importLimit={importLimitOf(boot.myLimits)}
          slack={boot.workspace.role === "owner" && chatShown}
          mutate={(b) => mutate(b)}
          onRefresh={() => refresh()}
          onClose={() => setImportWizard(false)}
          onAnki={(file, spaceId) => {
            setImportWizard(false);
            setAnkiImport({ file, spaceId });
          }}
          onSlack={() => {
            setImportWizard(false);
            location.hash = settingsHash({ area: "settings", section: "data", anchor: "slack" });
          }}
        />
      )}
      {ankiImport && (
        <StudyAnkiImport
          open
          initialFile={ankiImport.file}
          spaceId={ankiImport.spaceId}
          workspaceId={boot.workspace.id}
          spaces={liveSpaces}
          onClose={() => {
            setAnkiImport(null);
            refreshInBackground();
          }}
        />
      )}
      {newWorkspace && (
        <WorkspaceWizard
          boot={boot}
          act={act}
          onCreated={(id) => switchWorkspace(id, { fromSidebar: true })}
          onClose={() => setNewWorkspace(false)}
        />
      )}
      <NewSpaceDialog
        newSpace={newSpace}
        setNewSpace={setNewSpace}
        t={t}
        encryptedSpace={encryptedSpace}
        boot={boot}
        setE2eeDialog={setE2eeDialog}
        e2eeState={e2eeState}
        spaceName={spaceName}
        spaceIcon={spaceIcon}
        spaceColor={spaceColor}
        encryptTitles={encryptTitles}
        setEncryptedSpace={setEncryptedSpace}
        refresh={refresh}
        notifyError={notifyError}
        act={act}
        privateSpace={privateSpace}
        setSpaceName={setSpaceName}
        setSpaceIcon={setSpaceIcon}
        setSpaceColor={setSpaceColor}
        setPrivateSpace={setPrivateSpace}
        setEncryptTitles={setEncryptTitles}
      />
      <TemplateGallery
        templates={templates}
        setTemplates={setTemplates}
        templatesFor={templatesFor}
        setTemplatesFor={setTemplatesFor}
        setCreate={setCreate}
        t={t}
        savedTemplateCount={savedTemplateCount}
        shownCategory={shownCategory}
        setGalleryCategory={setGalleryCategory}
        online={online}
        newPageFromTemplate={newPageFromTemplate}
        currentSpaceId={currentSpaceId}
        boot={boot}
        canCreate={canCreate}
        notifyError={notifyError}
        setSavedTemplateCount={setSavedTemplateCount}
        liveSpaces={liveSpaces}
        openPage={openPage}
        activePages={activePages}
      />
      <SaveTemplateDialog
        templateName={templateName}
        setTemplateName={setTemplateName}
        t={t}
        pageId={pageId}
        templateTitle={templateTitle}
        data={data}
        privateTemplate={privateTemplate}
        templateScope={templateScope}
        templateSpaceRefs={templateSpaceRefs}
        mutate={mutate}
        setTemplateSpaceRefs={setTemplateSpaceRefs}
        notifyError={notifyError}
        notify={notify}
        setTemplateTitle={setTemplateTitle}
        setPrivateTemplate={setPrivateTemplate}
        boot={boot}
        setTemplateScope={setTemplateScope}
      />
      {subspaceMenu && subspaceMenuView(subspaceMenu)}
      <PageContextMenu
        safePadding={safeCollisionPadding()}
        pageMenu={pageMenu}
        setPageMenu={setPageMenu}
        t={t}
        todayFavoriteLabel={todayFavoriteLabel}
        selectedPages={selectedPages}
        pagesLabel={pagesLabel}
        openJournalToday={openJournalToday}
        openPage={openPage}
        act={act}
        bulkBusy={bulkBusy}
        tooManyPages={tooManyPages}
        setBulkTarget={setBulkTarget}
        setBulkAsRecords={setBulkAsRecords}
        setBulkDialog={setBulkDialog}
        bulkPages={bulkPages}
        selectionMenuItems={selectionMenuItems}
        pageId={pageId}
        screen={screen}
        boot={boot}
        tabs={tabs}
        wide={wide}
        openSplit={openSplit}
        openPageAs={openPageAs}
        branchId={branchId}
        setTreeBranch={setTreeBranch}
        hasSubPages={hasSubPages}
        notify={notify}
        notifyError={notifyError}
        toggleTodayFavorite={toggleTodayFavorite}
        setShare={setShare}
        canCreate={canCreate}
        addPage={addPage}
        setIconPicker={setIconPicker}
        setMove={setMove}
        setPageExport={setPageExport}
        downloadFolder={downloadFolder}
        leaveDeleted={leaveDeleted}
        sheetMenus={sheetMenus}
        titledPages={titledPages}
        commentsShown={commentsShown}
        setComments={setComments}
        setCoverPicker={setCoverPicker}
        allPagesWide={allPagesWide}
      />
      {metaMove && (
        <MetaResolveDialog
          open
          title={t("Tags und Eigenschaften mitnehmen", "Bring tags and properties along")}
          intro={moveIntro(t, metaMove.target)}
          items={metaMove.items}
          target={metaMove.target}
          confirm={t("Verschieben", "Move")}
          onClose={() => setMetaMove(null)}
          onConfirm={async (plan) => {
            const run = metaMove.run;
            setMetaMove(null);
            await run(plan);
          }}
        />
      )}
      {move && (
        <MovePageDialog
          open
          onClose={() => setMove(false)}
          page={activePages.find((p) => p.id === pageId)}
          workspaces={boot.workspaces}
          currentWorkspace={boot.workspace.id}
          current={{ spaces: boot.spaces, pages: activePages }}
          onMove={async ({ spaceId: target, parentId, parentRowId, workspaceId, meta }) => {
            const moved = pageId;
            const r = await act({
              action: "page.move",
              workspaceId: boot.workspace.id,
              pageId: moved,
              parentId,
              ...(!!parentId && !!parentRowId && { parentRowId }),
              spaceId: target,
              // Tags and properties of the source space, as chosen (#136).
              ...(!!meta && { meta }),
            });
            if (!r) return false;
            // Follow the page into the other workspace. The move is done, so
            // the dialog closes now; switching and loading the page show their
            // own progress (and report their own errors) behind it.
            if (workspaceId !== boot.workspace.id && moved)
              runWorkspaceAction(switchWorkspace(workspaceId).then(() => openPage(moved)));
            return true;
          }}
        />
      )}
      {reminderFor && <PageReminderDialog target={reminderFor} onClose={() => setReminderFor(null)} />}
      {inboxSort && (
        <InboxSort
          pageId={inboxSort}
          onChanged={refresh}
          onClose={() => {
            setInboxSort(null);
            refreshInBackground();
          }}
        />
      )}
      {pageQr && data && (
        <ItemQrDialog pageId={data.page.id} title={data.page.title || t("Ohne Titel", "Untitled")} onClose={() => setPageQr(false)} />
      )}
      {pageExport && data && (
        <PageExportDialog
          page={data.page}
          onClose={() => setPageExport(false)}
          legacy={async () => {
            if (data.page.kind === "document") {
              const { exportDocumentHtml } = await import("@/modules/documents/document-html");
              const body = exportDocumentHtml(html.current, { captionNumbers: !!data.page.caption_numbers });
              return {
                name: `${data.page.title}.html`,
                text: `<!doctype html><html lang="de"><meta charset="utf-8"><title>${data.page.title.replace(/[<>&]/g, "")}</title><body>${body}</body></html>`,
                mime: "text/html",
                html: body,
              };
            }
            return {
              name: `${data.page.title}.json`,
              text: JSON.stringify({ database: data.database, rows: data.rows }, null, 2),
              mime: "application/json",
            };
          }}
        />
      )}
      {/* "Hide keyboard" for text fields outside the editors, dialogs included. */}
      <HideKeyboardButton />
      <MobileTabBar
        active={screen === "home" ? "home" : screen === "inbox" ? "inbox" : null}
        unread={unreadNotifications}
        newTasks={screen === "tasks" ? 0 : boot.newTasks || 0}
        mailUnread={screen === "mail" ? 0 : mailUnread}
        hidden={keyboardOpen || (focusMode && screen === "page")}
        onHome={() => go("home")}
        onSearch={(restoreFocus) => {
          setMobile(false);
          openSearch({ restoreFocus });
        }}
        // The phone has no Shift: its "+" keeps the window with the kinds.
        onNew={canCreate ? () => newPageFromNavigation(true) : undefined}
        onInbox={() => go("inbox")}
        onMenu={() => setMobile((open) => !open)}
      />
      <Toaster />
      <div className="upload-panels">
        {folderTrees.panel}
        <EncryptedTransfersHost />
        {filePages.panel}
      </div>
      <FileVersionsHost />
      {folderDrop && (
        <FolderDrop
          key={`${folderDrop.targetId}/${folderDrop.files.files[0].id}`}
          drop={folderDrop.files}
          targetId={folderDrop.targetId}
          workspaceId={boot.workspace.id}
          spaces={boot.spaces}
          pages={activePages}
          onDone={() => setFolderDrop(null)}
        />
      )}
      {sheetDatabases && (
        <SheetDatabaseUpload
          {...sheetDatabases}
          onCreated={(page) => {
            filePagesCreated(page);
            runWorkspaceAction(openPage(page.id));
          }}
          onDone={() => setSheetDatabases(null)}
          onError={notifyError}
        />
      )}
      <FilePageUploadDialog
        open={fileUploadDialog}
        onClose={() => setFileUploadDialog(false)}
        spaces={liveSpaces.filter((sp) => !sp.encrypted && !sp.encrypt_titles)}
        pages={activePages}
        spaceId={currentSpaceId}
        onPick={(sid, parentId) => {
          setFileUploadDialog(false);
          pickFilePages(sid, parentId);
        }}
      />
    </>
  );
}
