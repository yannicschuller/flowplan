import { foldAllSections } from "@/modules/ui/heading-folds";
import { desktopApp, desktopPageLink, inDesktopApp, nativeApp, offerDesktopApp, openInWindow } from "@/modules/ui/native-app";
import { currentOS } from "@/modules/shared/device-os";
import { useT } from "@/modules/i18n/ui/i18n";
import { OfflineStatus } from "@/modules/offline/ui/offline-status";
import { SaveStatusBadge } from "@/modules/documents/ui/save-status-badge";
import { isPendingPage } from "@/modules/ui/offline-pending";
import { OfflineMark } from "@/modules/offline/ui/offline-mark";
import { pageLocationHash } from "@/modules/ui/page-location";
import { preferredCombo } from "@/modules/ui/keymap";
import { openPageReview } from "@/modules/documents/ui/page-review";
import { Bell, Star, Clock, UsersThree, Trash, BookOpen, PaintBrush, PencilSimple, ListDashes, DotsThree, ListNumbers, AppWindow, Desktop, ShareNetwork, ChatCircle, ArrowRight, FileText, FilePdf, Table, Lock, Copy, DownloadSimple, SquaresFour, Flag, ArrowsInLineVertical, ArrowsOutLineVertical, ArrowsOutLineHorizontal, Image as ImageIcon, UserCheck, QrCode, Sparkle, MarkdownLogo, Presentation as PresentIcon, SquareSplitHorizontal, CalendarDot, Crosshair, Archive, BellRinging, CloudCheck, ListChecks, LockKey } from "@phosphor-icons/react";
import { openPageAliases, AliasIcon } from "@/modules/documents/ui/page-aliases";
import { requestPrint } from "@/modules/import-export/ui/print-dialog";
import { downloadPdf } from "@/modules/import-export/ui/export-download";
import { exportName } from "@/modules/shared/export-name";
import { useCallback } from "react";
import { useLeaving } from "@/modules/ui/ui/motion";
import * as PageMenu from "@/modules/documents/ui/page-menu";
import { guardChromeTouches } from "../mobile-tab-bar";
import { Avatar } from "@/modules/ui/ui/ui";
import { hasListedChildren } from "@/modules/app-shell/document-list";
import { compactHeaderCommand, compactHeaderOn } from "@/modules/database-model/compact-header";
import { FollowButton, ReadersButton } from "@/modules/documents/ui/page-activity";
import { DiscussionsButton } from "@/modules/comments/ui/discussions-popover";
import { PROTECTABLE_KINDS } from "@/modules/page-locks/protected-kinds";
import { openPageReminder } from "@/modules/notifications/ui/page-reminder-open";
import { showsFullWidth } from "@/modules/document-model/page-width-pref";
// Calls (#952): the header's button; the call itself loads with the first call (modules/calls/ui/call-host.tsx).
import { CallButton } from "@/modules/calls/ui/call-button";
import { runWorkspaceAction } from "../background-tasks";
import { BreadcrumbBar } from "../breadcrumb-bar";
import type { ShellModel } from "../shell-model";
// Who else has the page open: avatars pop in when someone arrives and
// shrink away when they leave.
function PresenceAvatars({ users }: { users: { id: string; name: string }[] }) {
  const idOf = useCallback((u: { id: string }) => u.id, []);
  const shown = useLeaving(users, idOf);
  return (
    <div className="presence">
      {shown.map(({ item: u, leaving }) => (
        <span key={u.id} className={`presence-item${leaving ? " leaving" : ""}`} aria-hidden={leaving || undefined}>
          <Avatar name={u.name} userId={u.id} small />
        </span>
      ))}
    </div>
  );
}
// The page menu's "Aufgaben in Datenbank verschieben …" (#420): only for a
// document with task items – read from its text when the menu opens.
function TasksMenuItem({ readHtml, onSelect }: { readHtml: () => string; onSelect: () => void }) {
  const t = useT();
  if (!readHtml().includes('data-type="taskItem"')) return null;
  return (
    <PageMenu.Item className="dropdown-item" onSelect={onSelect}>
      <ListChecks />
      {t("Aufgaben in Datenbank verschieben …", "Move tasks to a database …")}
    </PageMenu.Item>
  );
}
export function ShellTopBar({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { atRender, addressNav, core, dialogs, docListPlace, env, frames, journalOpeners, offlineSetup, pageOpening, pageView, places, prefs, protectedPages, shortcutActions, shortcutState, sidePanels, spaceTree, treeBranchState, view } = shell;
  const { leaveDeleted } = addressNav;
  const { act, boot, busy, data, localOpen, missingPage, offlineQueue, online, pageId, readHtml, screen, signedOut } = core;
  const { comments, setAiSummary, setComments, setCoverPicker, setHistory, setIconPicker, setMove, setPageExport, setPageQr, setShare, setSourcePage, setSpaceKeys, setTasksToDatabase, setTemplateName, setToRecord } = dialogs;
  const { chooseDocPlace, docIndex, setDocListScreen, toggleDocList } = docListPlace;
  const { hydrated, phone, saveStatus, sheetMenus, t } = env;
  const { chooseCollapsed, docList, hint, keyHints, mac, setDesktopCollapsed, setDocList, setMobile, wide } = frames;
  const { toggleTodayFavorite } = journalOpeners;
  const { offlineKeep } = offlineSetup;
  const { openPage } = pageOpening;
  const { canRead, mayEdit, openComments, openSplitSearch, reading, splitShown, startPresentation, toggleReading } = pageView;
  const { collectionId, libraryPlace, subspaceId } = places;
  const { allPagesWide, commentsAbove, commentsShown, summaryRoute, titleRoute } = prefs;
  const { lockProtectedNow } = protectedPages;
  const { describeStep } = shortcutActions;
  const { printOpenPage } = shortcutState;
  const { showCommentsPanel } = sidePanels;
  const { spaceCrumbs } = spaceTree;
  const { hasSubPages, setTreeBranch } = treeBranchState;
  const { branchId } = atRender;
  const { editable, librarySpace, recordFull, recordView, sourceOpen, titledPages, todayJournal } = view;
  return (
    <>
      <header className="topbar relative" inert={!hydrated} ref={guardChromeTouches}>
        <BreadcrumbBar
          t={t}
          setMobile={setMobile}
          chooseCollapsed={chooseCollapsed}
          docList={docList}
          phone={phone}
          hint={hint}
          setDocListScreen={setDocListScreen}
          toggleDocList={toggleDocList}
          backHint={keyHints.visible ? preferredCombo("back", mac) : ""}
          forwardHint={keyHints.visible ? preferredCombo("forward", mac) : ""}
          describeStep={describeStep}
          boot={boot}
          screen={screen}
          data={data}
          spaceCrumbs={spaceCrumbs}
          titledPages={titledPages}
          recordView={recordView}
          subspaceId={subspaceId}
          librarySpace={librarySpace}
          libraryPlace={libraryPlace}
          collectionId={collectionId}
          missingPage={missingPage}
          pageId={pageId}
          busy={busy}
        />
        {/* Offline: a small icon instead of a banner over the page (#296). */}
        {!online && <OfflineStatus />}
        {screen === "page" && data?.offlineNew && localOpen ? (
          <span className="topbar-note items-center gap-fixed-7 text-muted-foreground [font-size:var(--text-xs)] journal-draft-note">
            <OfflineMark state={localOpen.state} />
            {localOpen.state === "failed"
              ? t("Nicht synchronisiert", "Not synced")
              : online && offlineQueue.syncing
                ? t("Synchronisieren …", "Syncing …")
                : t("Noch nicht synchronisiert", "Not yet synced")}
          </span>
        ) : screen === "page" && data?.draft ? (
          <span className="topbar-note items-center gap-fixed-7 text-muted-foreground [font-size:var(--text-xs)] journal-draft-note" role="status">
            <span className="subtle-dot size-fixed-5 [background:theme(--color-topbar-dot)] rounded-[50%]" />
            {data.draft.local
              ? t("Offline-Entwurf – wird angelegt, sobald die Verbindung zurück ist", "Offline draft – created once the connection is back")
              : t("Entwurf – wird beim ersten Schreiben angelegt", "Draft – created when you start writing")}
          </span>
        ) : screen === "page" && data ? (
          <div className="page-top-actions items-center shrink-0">
            {/* Saving and offline states cross-fade instead of switching hard.
                On phones the cloud shows only when there is something to
                report – changes on their way, an error – not while all is
                saved (nor while a page that just opened checks in). Offline
                the icon before it is the one indicator (#332). */}
            <SaveStatusBadge store={saveStatus} online={online} />
            <PresenceAvatars users={data.present.filter((u) => u.id !== boot.user.id).slice(0, 3)} />
            {!recordFull && !signedOut && <CallButton pageId={data.page.id} self={{ id: boot.user.id, name: boot.user.name }} />}
            {/* A record as a page (#231) has its own actions above it;
                these belong to the database. */}
            {!recordFull && (<>
            {canRead && (
              <button
                className={`icon-button read-mode-toggle topbar-phone-hidden${reading ? " active" : ""}`}
                title={(reading ? t("Bearbeiten", "Edit") : t("Lesemodus", "Reading mode")) + hint("readMode")}
                aria-label={reading ? t("Bearbeiten", "Edit") : t("Lesemodus", "Reading mode")}
                aria-pressed={reading}
                onClick={toggleReading}
              >
                {reading ? <PencilSimple size={20} /> : <BookOpen size={20} />}
              </button>
            )}
            {data.encrypted ? (
              <button className="button compact share-button topbar-phone-hidden" onClick={() => setSpaceKeys(data.encrypted!.spaceId)}>
                <LockKey size={15} />
                {t("Mitglieder", "Members")}
              </button>
            ) : (
              <button
                className="button compact share-button topbar-phone-hidden"
                onClick={() => setShare(true)}
              >
                <ShareNetwork size={15} />
                {t("Teilen", "Share")}
              </button>
            )}
            {/* On phones only with open comments (and their count);
                otherwise in the ⋯ menu. */}
            {!data.encrypted && commentsShown && (
              // Wide windows with the panel on the right: a popover first (the
              // last comments, "Alle anzeigen" opens the panel); the phone and
              // the comments above the text keep their direct button.
              phone || commentsAbove ? (
                <button
                  title={t("Kommentare", "Comments")}
                  aria-label={openComments ? t(`Kommentare (${openComments})`, `Comments (${openComments})`) : t("Kommentare", "Comments")}
                  className={`icon-button comments-button${comments ? " active" : ""}${openComments ? " has-count" : comments ? "" : " topbar-phone-hidden"}`}
                  onClick={() => comments ? setComments(false) : showCommentsPanel()}
                >
                  <ChatCircle size={20} />
                  {openComments > 0 && <small className="comments-count">{openComments}</small>}
                </button>
              ) : (
                <DiscussionsButton
                  pageId={data.page.id}
                  comments={data.comments}
                  textComments={data.page.kind === "document"}
                  active={comments}
                  openCount={openComments}
                  className={`icon-button comments-button${comments ? " active" : ""}${openComments ? " has-count" : ""}`}
                  onSeeAll={showCommentsPanel}
                  onClosePanel={() => setComments(false)}
                  following={data.following}
                  onFollow={(follow) => runWorkspaceAction(act({ action: "page.follow", pageId: data.page.id, follow }))}
                />
              )
            )}
            {data.encrypted && (
              <span className="e2ee-page-lock" role="img" title={t("Ende-zu-Ende-verschlüsselt", "End-to-end encrypted")} aria-label={t("Ende-zu-Ende-verschlüsselt", "End-to-end encrypted")}>
                <LockKey size={18} weight="fill" aria-hidden="true" />
              </span>
            )}
            <ReadersButton readers={data.readers || []} />
            {data.following !== undefined && (
              <FollowButton
                className="topbar-phone-hidden"
                following={data.following}
                followers={data.followers || 0}
                onToggle={(follow) =>
                  act({ action: "page.follow", pageId: data.page.id, follow })
                }
              />
            )}
            <button
              className={`icon-button topbar-phone-hidden ${boot.favorites.includes(data.page.id) ? "starred" : ""}`}
              title={t("Favorit", "Favourite")}
              onClick={() =>
                act({
                  action: "favorite",
                  pageId: data.page.id,
                  value: !boot.favorites.includes(data.page.id),
                })
              }
            >
              <Star
                size={20}
                weight={
                  boot.favorites.includes(data.page.id) ? "fill" : "regular"
                }
              />
            </button>
            <PageMenu.Root label={t("Seitenaktionen", "Page actions")} sheet={sheetMenus} icon={<DotsThree size={24} />}>
                  {phone && (
                    <>
                      {/* Phones: what the top bar leaves out. Menu items
                          (a menu takes no Tab stops), their state as
                          aria-checked; follow and favourite keep the menu
                          open so the change shows. */}
                      <PageMenu.Group className="page-menu-quick">
                        {data.following !== undefined && (
                          <PageMenu.CheckboxItem
                            className="page-menu-quick-item follow"
                            checked={data.following}
                            onSelect={(e) => {
                              e.preventDefault();
                              runWorkspaceAction(act({ action: "page.follow", pageId: data.page.id, follow: !data.following }));
                            }}
                          >
                            <Bell size={22} weight={data.following ? "fill" : "regular"} />
                            <span>{t("Folgen", "Follow")}</span>
                          </PageMenu.CheckboxItem>
                        )}
                        <PageMenu.CheckboxItem
                          className="page-menu-quick-item favourite"
                          checked={boot.favorites.includes(data.page.id)}
                          onSelect={(e) => {
                            e.preventDefault();
                            runWorkspaceAction(act({ action: "favorite", pageId: data.page.id, value: !boot.favorites.includes(data.page.id) }));
                          }}
                        >
                          <Star size={22} weight={boot.favorites.includes(data.page.id) ? "fill" : "regular"} />
                          <span>{t("Favorit", "Favourite")}</span>
                        </PageMenu.CheckboxItem>
                        {data.encrypted ? (
                          <PageMenu.Item className="page-menu-quick-item" onSelect={() => setSpaceKeys(data.encrypted!.spaceId)}>
                            <LockKey size={22} />
                            <span>{t("Mitglieder", "Members")}</span>
                          </PageMenu.Item>
                        ) : (
                          <PageMenu.Item className="page-menu-quick-item" onSelect={() => setShare(true)}>
                            <ShareNetwork size={22} />
                            <span>{t("Teilen", "Share")}</span>
                          </PageMenu.Item>
                        )}
                      </PageMenu.Group>
                      {!data.encrypted && commentsShown && !openComments && !comments && (
                        <PageMenu.Item className="dropdown-item" onSelect={showCommentsPanel}>
                          <ChatCircle />
                          {t("Kommentare", "Comments")}
                        </PageMenu.Item>
                      )}
                      {canRead && (
                        <PageMenu.Item className="dropdown-item" onSelect={toggleReading}>
                          {reading ? <PencilSimple /> : <BookOpen />}
                          {reading ? t("Bearbeiten", "Edit") : t("Lesemodus", "Reading mode")}
                        </PageMenu.Item>
                      )}
                    </>
                  )}
                  {/* A journal and its days: the journal's "Heute" link as a
                      favourite of its own (#537). */}
                  {todayJournal && (
                    <PageMenu.Item className="dropdown-item" onSelect={() => runWorkspaceAction(toggleTodayFavorite(todayJournal.id))}>
                      <CalendarDot />
                      {boot.todayFavorites?.includes(todayJournal.id)
                        ? t("Heute aus Favoriten entfernen", "Remove today from favourites")
                        : t("Heute zu Favoriten", "Add today to favourites")}
                    </PageMenu.Item>
                  )}
                  {/* Grouped with labels (design review): appearance as a
                      submenu (a section of its own in the phone sheet), then
                      editing, sharing and export, the view, and managing. */}
                  <PageMenu.Sub label={t("Darstellung", "Appearance")} icon={<PaintBrush />}>
                    <PageMenu.Item
                      className="dropdown-item"
                      onSelect={() => {
                        setIconPicker(true);
                      }}
                    >
                      <Flag />
                      {t("Icon ändern", "Change icon")}
                    </PageMenu.Item>
                    {!data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => setCoverPicker(true)}
                      >
                        <ImageIcon />
                        {t("Cover ändern", "Change cover")}
                      </PageMenu.Item>
                    )}
                    {/* With "Seiten in voller Breite anzeigen" on (#257) every
                        page is wide for this person: the page's own switch
                        shows as on and locked, and says why. It still
                        applies for everyone else. */}
                    <PageMenu.Item
                      className="dropdown-item"
                      disabled={allPagesWide}
                      title={
                        allPagesWide
                          ? t(
                              "Deine Einstellung „Seiten in voller Breite anzeigen“ zeigt alle Seiten in voller Breite (Einstellungen → Darstellung & Sprache).",
                              "Your setting “Show pages at full width” shows every page at full width (Settings → Appearance & language).",
                            )
                          : undefined
                      }
                      onSelect={() =>
                        act({
                          action: "page.update",
                          pageId,
                          patch: { full_width: !data.page.full_width },
                        })
                      }
                    >
                      <ArrowsOutLineHorizontal />
                      {t("Volle Breite", "Full width")}{" "}{showsFullWidth(data.page.full_width, allPagesWide) ? "✓" : ""}
                      {allPagesWide && <small className="dropdown-hint">{t("Deine Einstellung", "Your setting")}</small>}
                    </PageMenu.Item>
                    {/* "Kompakter Kopf" (#1078, modules/database-model/compact-header.ts):
                        stored with the database, for everyone. */}
                    {data.page.kind === "database" && mayEdit && !data.locked && !recordFull && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => act(compactHeaderCommand(data.page.id, !compactHeaderOn(data.page, data.database?.settings)))}
                      >
                        <ArrowsInLineVertical />
                        {t("Kompakter Kopf", "Compact header")}{" "}{compactHeaderOn(data.page, data.database?.settings) ? "✓" : ""}
                      </PageMenu.Item>
                    )}
                    {data.page.kind === "document" && !data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() =>
                          act({
                            action: "page.update",
                            pageId,
                            patch: { caption_numbers: !data.page.caption_numbers },
                          })
                        }
                      >
                        <ListNumbers />
                        {t("Beschriftungen nummerieren", "Number captions")}{" "}{data.page.caption_numbers ? "✓" : ""}
                      </PageMenu.Item>
                    )}
                    <PageMenu.Item
                      className="dropdown-item"
                      onSelect={() =>
                        act({
                          action: "page.update",
                          pageId,
                          patch: {
                            font: data.page.font === "serif" ? "sans" : "serif",
                          },
                        })
                      }
                    >
                      <FileText />
                      {t("Schrift wechseln", "Change font")}
                    </PageMenu.Item>
                  </PageMenu.Sub>
                  <PageMenu.Section label={t("Bearbeiten", "Edit")}>
                    {!data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={async () => {
                          const r = await act({
                            action: "page.duplicate",
                            pageId,
                          });
                          if (r?.id) runWorkspaceAction(openPage(String(r.id)));
                        }}
                      >
                        <Copy />
                        {t("Duplizieren", "Duplicate")}
                      </PageMenu.Item>
                    )}
                    <PageMenu.Item
                      className="dropdown-item"
                      onSelect={() => setMove(true)}
                    >
                      <ArrowRight />
                      {t("Verschieben", "Move")}
                    </PageMenu.Item>
                    {/* The sidebar's tree shows this branch (#318); on phones the drawer opens to show it. */}
                    {hasSubPages(data.page.id) && branchId !== data.page.id && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => {
                          setTreeBranch(data.page.id);
                          if (phone) setMobile(true);
                          else setDesktopCollapsed(false);
                        }}
                      >
                        <Crosshair />
                        {t("Im Seitenbaum fokussieren", "Focus in sidebar")}
                      </PageMenu.Item>
                    )}
                    {/* Its sub-pages in the document list (#1010), which stays on that place. */}
                    {hasListedChildren(docIndex, data.page.id) && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => {
                          chooseDocPlace({ kind: "page", id: data.page.id });
                          setDocList(true);
                          if (phone) setDocListScreen(true);
                        }}
                      >
                        <ListDashes />
                        {t("Unterseiten in der Dokumentliste", "Sub-pages in the document list")}
                      </PageMenu.Item>
                    )}
                    {data.page.kind !== "database" && !data.page.journal_date && !data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => setToRecord({ pageId: data.page.id })}
                      >
                        <Table />
                        {t("In Datenbank verschieben …", "Move into database …")}
                      </PageMenu.Item>
                    )}
                    {data.page.kind === "document" && editable && !data.locked && !data.encrypted && !data.draft && !data.offlineNew && (
                      <TasksMenuItem readHtml={readHtml} onSelect={() => setTasksToDatabase(true)} />
                    )}
                    {!data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => setTemplateName(true)}
                      >
                        <SquaresFour />
                        {t("Als Vorlage speichern", "Save as template")}
                      </PageMenu.Item>
                    )}
                    {data.page.kind === "document" && !data.locked && !data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => setSourcePage(sourceOpen ? null : data.page.id)}
                      >
                        <MarkdownLogo />
                        {sourceOpen
                          ? t("Markdown-Ansicht schließen", "Close Markdown view")
                          : editable
                            ? t("Als Markdown bearbeiten", "Edit as Markdown")
                            : t("Als Markdown anzeigen", "View as Markdown")}
                      </PageMenu.Item>
                    )}
                    {!data.encrypted && (
                      <PageMenu.Item className="dropdown-item" onSelect={() => openPageAliases(data.page.id)}>
                        <AliasIcon />
                        {t("Aliasse …", "Aliases …")}
                      </PageMenu.Item>
                    )}
                    <PageMenu.Item
                      className="dropdown-item"
                      onSelect={() =>
                        act({
                          action: "page.update",
                          pageId,
                          patch: { locked: !data.page.locked },
                        })
                      }
                    >
                      <Lock />
                      {data.page.locked ? t("Seite entsperren", "Unlock page") : t("Seite sperren", "Lock page")}
                    </PageMenu.Item>
                    {/* Protected pages (#950): marked by who may edit;
                        unmarking needs the space unlocked. */}
                    {editable && !data.locked && !data.encrypted && PROTECTABLE_KINDS.includes(data.page.kind) && (!data.protection || data.protection.rootId === data.page.id) && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => runWorkspaceAction(act({ action: "protection.page", pageId: data.page.id, protected: !data.page.protected_at }))}
                      >
                        <LockKey />
                        {data.page.protected_at ? t("Schutz aufheben", "Remove protection") : t("Seite schützen", "Protect page")}
                      </PageMenu.Item>
                    )}
                    {data.protection && (
                      <PageMenu.Item className="dropdown-item" onSelect={() => runWorkspaceAction(lockProtectedNow())}>
                        <LockKey />
                        {t("Jetzt sperren", "Lock now")}
                      </PageMenu.Item>
                    )}
                  </PageMenu.Section>
                  <PageMenu.Section label={t("Teilen & Export", "Share & export")}>
                    {!data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => setPageExport(true)}
                      >
                        <DownloadSimple />
                        {t("Exportieren", "Export")}
                      </PageMenu.Item>
                    )}
                    {!data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => printOpenPage()}
                      >
                        <FileText />
                        {t("Drucken / PDF", "Print / PDF")}
                      </PageMenu.Item>
                    )}
                    {/* A real PDF file from the server (#1205), with the same options. */}
                    {!data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => {
                          const { id, title, kind, workspace_id } = data.page;
                          requestPrint({
                            kind: "page",
                            download: true,
                            // The PDF templates (#1206) of the workspace, of a database also its own.
                            templates: kind === "database" ? { databaseId: id } : { workspaceId: workspace_id },
                            run: (options, templateId) => downloadPdf({ pageId: id }, options, `${exportName(title)}.pdf`, templateId),
                          });
                        }}
                      >
                        <FilePdf />
                        {t("PDF herunterladen", "Download PDF")}
                      </PageMenu.Item>
                    )}
                    <PageMenu.Item className="dropdown-item" onSelect={() => setPageQr(true)}>
                      <QrCode />
                      {t("QR-Code", "QR code")}
                    </PageMenu.Item>
                    {data.page.kind === "document" && !data.locked && !data.encrypted && (
                      <PageMenu.Item className="dropdown-item" onSelect={startPresentation}>
                        <PresentIcon />
                        {t("Präsentieren", "Present")}
                      </PageMenu.Item>
                    )}
                    {/* The desktop app: from a browser on a computer, the page
                        opens there (flowplan://open); inside the app, in a
                        window of its own. */}
                    {offerDesktopApp(currentOS(), inDesktopApp() || !!desktopApp(), nativeApp()) ? (
                      <PageMenu.Item className="dropdown-item" onSelect={() => { location.href = desktopPageLink(location.origin, data.page.id); }}>
                        <Desktop />
                        {t("In Desktop-App öffnen", "Open in desktop app")}
                      </PageMenu.Item>
                    ) : openInWindow() ? (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => openInWindow()?.(`${location.origin}${location.pathname}${pageLocationHash({ pageId: data.page.id })}`)}
                      >
                        <AppWindow />
                        {t("In neuem Fenster öffnen", "Open in new window")}
                      </PageMenu.Item>
                    ) : null}
                  </PageMenu.Section>
                  <PageMenu.Section label={t("Ansicht", "View")}>
                    {wide && (
                      <PageMenu.Item className="dropdown-item" onSelect={openSplitSearch}>
                        <SquareSplitHorizontal />
                        {splitShown ? t("Andere Seite daneben öffnen …", "Open another page beside it …") : t("Seite daneben öffnen …", "Open a page beside it …")}
                      </PageMenu.Item>
                    )}
                    {data.page.kind === "document" && !sourceOpen && (
                    <PageMenu.Item className="dropdown-item" onSelect={() => foldAllSections(true)}>
                      <ArrowsInLineVertical />
                      {t("Alle Abschnitte einklappen", "Collapse all sections")}
                    </PageMenu.Item>
                    )}
                    {data.page.kind === "document" && !sourceOpen && (
                    <PageMenu.Item className="dropdown-item" onSelect={() => foldAllSections(false)}>
                      <ArrowsOutLineVertical />
                      {t("Alle Abschnitte ausklappen", "Expand all sections")}
                    </PageMenu.Item>
                    )}
                    {data.page.kind === "document" && !data.locked && summaryRoute.availability !== "hidden" && (
                      <PageMenu.Item
                        className="dropdown-item"
                        disabled={summaryRoute.availability === "blocked"}
                        title={summaryRoute.availability === "blocked" ? t("KI hat keinen Zugriff auf diese Seite", "The AI has no access to this page") : undefined}
                        onSelect={() => {
                          setComments(false);
                          setAiSummary({ pageId: data.page.id, title: data.page.title, kind: "page", encrypted: !!data.encrypted });
                        }}
                      >
                        <Sparkle />
                        {t("Mit KI zusammenfassen", "Summarise with AI")}
                        {summaryRoute.availability === "blocked" && (
                          <small className="dropdown-hint">{t("KI hat keinen Zugriff auf diese Seite", "The AI has no access to this page")}</small>
                        )}
                      </PageMenu.Item>
                    )}
                    {data.page.kind === "document" && editable && !data.locked && !data.draft && !data.encrypted && titleRoute.availability !== "hidden" && (
                      <PageMenu.Item
                        className="dropdown-item"
                        disabled={titleRoute.availability === "blocked"}
                        onSelect={() => window.dispatchEvent(new CustomEvent("flowplan:suggest-title", { detail: data.page.id }))}
                      >
                        <Sparkle />
                        {t("Titel mit KI vorschlagen", "Suggest a title with AI")}
                        {titleRoute.availability === "blocked" && (
                          <small className="dropdown-hint">{t("KI hat keinen Zugriff auf diese Seite", "The AI has no access to this page")}</small>
                        )}
                      </PageMenu.Item>
                    )}
                  </PageMenu.Section>
                  <PageMenu.Section label={t("Verwaltung", "Manage")}>
                    <PageMenu.Item className="dropdown-item" onSelect={() => openPageReview(data.page.id)}>
                      <UserCheck />
                      {t("Besitzer und Prüfung …", "Owner and review …")}
                    </PageMenu.Item>
                    <PageMenu.Item className="dropdown-item" onSelect={() => openPageReminder({ pageId: data.page.id, rowId: null, title: data.page.title })}>
                      <BellRinging />
                      {t("Erinnern …", "Remind me …")}
                    </PageMenu.Item>
                    {!data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => setHistory(true)}
                      >
                        <Clock />
                        {t("Versionsverlauf", "Version history")}
                      </PageMenu.Item>
                    )}
                    {data.page.kind === "document" && !data.encrypted && (
                      <PageMenu.Item
                        className="dropdown-item"
                        // The open editor shows or hides who wrote what.
                        onSelect={() =>
                          window.dispatchEvent(new CustomEvent("flowplan:authors", { detail: data.page.id }))
                        }
                      >
                        <UsersThree />
                        {t("Autoren anzeigen", "Show authors")}
                      </PageMenu.Item>
                    )}
                    {/* The page with every page below it – a database with its records – and their files on this device (#417). */}
                    {offlineKeep.enabled && !isPendingPage(data.page.id) &&
                      (data.encrypted ? (
                        <PageMenu.Item className="dropdown-item" disabled>
                          <CloudCheck />
                          {t("Offline behalten", "Keep offline")}
                          <small className="dropdown-hint">{t("Verschlüsselte Bereiche bleiben nur online.", "Encrypted spaces stay online-only.")}</small>
                        </PageMenu.Item>
                      ) : offlineKeep.kept({ kind: "space", id: data.page.space_id }) ? (
                        <PageMenu.CheckboxItem className="dropdown-item" checked disabled>
                          <CloudCheck />
                          {t("Offline behalten", "Keep offline")} ✓
                          <small className="dropdown-hint">{t("Der ganze Bereich wird offline behalten.", "The whole space is kept offline.")}</small>
                        </PageMenu.CheckboxItem>
                      ) : (
                        <PageMenu.CheckboxItem
                          className="dropdown-item"
                          checked={offlineKeep.kept({ kind: "page", id: data.page.id })}
                          onSelect={() => runWorkspaceAction(offlineKeep.toggle({ kind: "page", id: data.page.id }, !offlineKeep.kept({ kind: "page", id: data.page.id })))}
                        >
                          <CloudCheck />
                          {t("Offline behalten", "Keep offline")}{" "}{offlineKeep.kept({ kind: "page", id: data.page.id }) ? "✓" : ""}
                        </PageMenu.CheckboxItem>
                      ))}
                  </PageMenu.Section>
                  <PageMenu.Separator className="dropdown-separator" />
                  {/* Archive (#806): out of the tree and the search, the
                      page stays open with its banner. */}
                  <PageMenu.Item
                    className="dropdown-item"
                    onSelect={() => runWorkspaceAction(act({ action: data.page.archived_at ? "page.unarchive" : "page.archive", pageId: data.page.id }))}
                  >
                    <Archive />
                    {data.page.archived_at ? t("Aus dem Archiv holen", "Restore from archive") : t("Archivieren", "Archive")}
                  </PageMenu.Item>
                  <PageMenu.Item
                    className="dropdown-item danger"
                    onSelect={async () => {
                      // Gone at once; a refusal opens the page again.
                      const deleted = pageId;
                      const pending = act({ action: "page.delete", pageId: deleted });
                      leaveDeleted(deleted);
                      if (!(await pending) && deleted) runWorkspaceAction(openPage(deleted));
                    }}
                  >
                    <Trash />
                    {t("In den Papierkorb", "Move to trash")}
                  </PageMenu.Item>
            </PageMenu.Root>
            </>)}
          </div>
        ) : (
          <span className="topbar-note items-center gap-fixed-7 text-muted-foreground [font-size:var(--text-xs)]">
            <span className="subtle-dot size-fixed-5 [background:theme(--color-topbar-dot)] rounded-[50%]" />
            {t("Dein Raum für Ideen", "Your room for ideas")}
          </span>
        )}
      </header>
    </>
  );
}
