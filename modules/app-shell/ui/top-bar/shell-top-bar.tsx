import { foldAllSections } from "@/modules/ui/heading-folds";
import { desktopApp, desktopPageLink, inDesktopApp, nativeApp, offerDesktopApp, openInWindow } from "@/modules/ui/native-app";
import { currentOS } from "@/modules/shared/device-os";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { OfflineStatus } from "@/modules/offline/ui/offline-status";
import { UnsentNote } from "@/modules/unsent/ui/unsent-note";
import { SaveStatusBadge } from "@/modules/documents/ui/save-status-badge";
import { isPendingPage } from "@/modules/ui/offline-pending";
import { OfflineMark } from "@/modules/offline/ui/offline-mark";
import { pageLocationHash } from "@/modules/ui/page-location";
import { preferredCombo, shortcutHint, type ShortcutAction } from "@/modules/ui/keymap";
import { openPageReview } from "@/modules/documents/ui/page-review";
import { Bell, BellSlash, Star, Clock, UsersThree, Trash, BookOpen, PaintBrush, PencilSimple, ListDashes, DotsThree, DotsThreeCircle, LinkSimple, ClipboardText, TextAa, ListBullets, ListNumbers, AppWindow, Desktop, ShareNetwork, ChatCircle, ArrowsDownUp, ArrowRight, FileText, FilePdf, FileZip, Table, Lock, Copy, DownloadSimple, SquaresFour, Flag, ArrowsInLineVertical, ArrowsOutLineVertical, ArrowsOutLineHorizontal, Image as ImageIcon, UserCheck, QrCode, Sparkle, MarkdownLogo, Presentation as PresentIcon, Screencast, SquareSplitHorizontal, CalendarDot, Crosshair, Archive, BellRinging, CloudCheck, ListChecks, Key, LockKey, PencilSimpleLine } from "@phosphor-icons/react";
import { openPageAliases, AliasIcon } from "@/modules/documents/ui/page-aliases";
import { requestPrint } from "@/modules/import-export/ui/print-dialog";
import { downloadPdf } from "@/modules/import-export/ui/export-download";
import { exportName } from "@/modules/shared/export-name";
import { useCallback } from "react";
import { useLeaving } from "@/modules/ui/ui/motion";
import { ARRANGE_BLOCKS_EVENT } from "@/modules/documents/block-arrange";
import * as PageMenu from "@/modules/documents/ui/page-menu";
import { MenuSwitch } from "@/modules/ui/ui/menu-switch";
import { guardChromeTouches } from "../mobile-tab-bar";
import { Avatar, api } from "@/modules/ui/ui/ui";
import { hasListedChildren } from "@/modules/app-shell/document-list";
import { compactHeaderCommand, compactHeaderOn } from "@/modules/database-model/compact-header";
import { ReadersButton } from "@/modules/documents/ui/page-activity";
import { DiscussionsButton } from "@/modules/comments/ui/discussions-popover";
import { useOutlineOpen } from "@/modules/documents/ui/document-outline";
import { countWords } from "@/modules/documents/ui/focus-bar";
import { setSmallText, useSmallTextPages } from "@/modules/document-model/small-text-client";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { relativeTime } from "@/modules/ui/ui/format";
import { PROTECTABLE_KINDS } from "@/modules/page-locks/protected-kinds";
import { openPageReminder } from "@/modules/notifications/ui/page-reminder-open";
import { showsFullWidth } from "@/modules/document-model/page-width-pref";
// Calls (#952): the header's button; the call itself loads with the first call (modules/calls/ui/call-host.tsx).
import { CallButton } from "@/modules/calls/ui/call-button";
import { showOnDisplay } from "@/modules/ui/ui/show-on-display";
import { runWorkspaceAction } from "../background-tasks";
import { BreadcrumbBar } from "../breadcrumb-bar";
import { renamePage } from "../page-context-menu";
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
// "Edited 2 h ago" next to the actions. The shell's clock ticks every minute
// and is null until the browser has mounted: the first render (server,
// hydration) shows nothing.
function EditedLabel({ updatedAt, clock }: { updatedAt: string; clock: number | null }) {
  const t = useT();
  const locale = useLocale();
  if (clock === null || !updatedAt) return null;
  return (
    <span className="page-edited topbar-phone-hidden">
      {t("Bearbeitet ", "Edited ")}
      {relativeTime(updatedAt, clock, locale)}
    </span>
  );
}
// The menu's footer: when the page last changed and, for a document, how
// long it is. Read when the menu opens, not on every render of the bar.
function PageEdited({ updatedAt, words }: { updatedAt: string; words: (() => string) | null }) {
  const t = useT();
  const when = new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(updatedAt) ? updatedAt : updatedAt.replace(" ", "T") + "Z");
  const count = words ? countWords(words()) : null;
  return (
    <>
      <span className="page-menu-footer-label">{t("Zuletzt bearbeitet", "Last edited")}</span>
      {Number.isFinite(when.getTime()) && <span>{when.toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}</span>}
      {count !== null && <span>{count === 1 ? t("1 Wort", "1 word") : t(`${count.toLocaleString(LOCALE_TAG)} Wörter`, `${count.toLocaleString(LOCALE_TAG)} words`)}</span>}
    </>
  );
}
export function ShellTopBar({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { addPageFlow, atRender, addressNav, core, dialogs, docListPlace, env, frames, journalOpeners, offlineSetup, pageOpening, pageView, places, prefs, protectedPages, shortcutActions, shortcutState, sidePanels, spaceTree, treeBranchState, view } = shell;
  const { downloadFolder } = addPageFlow;
  const { leaveDeleted } = addressNav;
  const { act, boot, busy, data, localOpen, missingPage, notify, notifyError, offlineQueue, online, pageId, readHtml, screen, signedOut, titleOf, unsent } = core;
  const { comments, share, setAiSummary, setComments, setCoverPicker, setHistory, setIconPicker, setMove, setPageExport, setPageQr, setShare, setSourcePage, setSpaceKeys, setTasksToDatabase, setTemplateName, setToRecord } = dialogs;
  const { docIndex, setDocListScreen, showDocList, toggleDocList } = docListPlace;
  const { hydrated, phone, saveStatus, sheetMenus, t } = env;
  const { chooseCollapsed, docList, hint, keyHints, mac, setDesktopCollapsed, setMobile, wide } = frames;
  const { toggleTodayFavorite } = journalOpeners;
  const { offlineKeep } = offlineSetup;
  const { openPage } = pageOpening;
  const { canRead, mayEdit, openComments, openSplitSearch, presentDisplays, reading, splitShown, startPresentation, toggleReading } = pageView;
  const { collectionId, libraryPlace, officeShown, subspaceId } = places;
  const { allPagesWide, commentsAbove, commentsShown, summaryRoute, titleRoute, resultsRoute } = prefs;
  const { lockProtectedNow } = protectedPages;
  const { describeStep } = shortcutActions;
  const { printOpenPage } = shortcutState;
  const { showCommentsPanel } = sidePanels;
  const { spaceCrumbs } = spaceTree;
  const { hasSubPages, setTreeBranch } = treeBranchState;
  const { branchId } = atRender;
  const { editable, librarySpace, recordFull, recordView, sourceOpen, titledPages, todayJournal } = view;
  const [outlineOpen, setOutline] = useOutlineOpen();
  const smallText = useSmallTextPages().has(data?.page.id ?? "");
  const starred = !!data && boot.favorites.includes(data.page.id);
  const shortcut = (action: ShortcutAction) => (keyHints.visible ? shortcutHint(action, mac) : "");
  // "Link kopieren": the page's address, as in the share dialog.
  const copyLink = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(`${location.origin}${location.pathname}${pageLocationHash({ pageId: data.page.id })}`);
      notify(t("Link kopiert", "Link copied"));
    } catch {
      notifyError(new Error(t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard.")));
    }
  };
  // "Seiteninhalt kopieren": the page as Markdown, the text of "Als Markdown bearbeiten".
  const copyContents = async () => {
    if (!data) return;
    try {
      const { markdown, blocks } = await api<{ markdown: string; blocks: { html: string }[] }>("/api/command", { action: "document.markdown", pageId: data.page.id, html: readHtml() });
      // A block Markdown cannot hold is a marker line in the source text; its content is
      // in `blocks`. Put it back as HTML so the copy keeps it.
      const whole = markdown.replace(/^<!-- flowplan:block (\d{1,5})(?: [^\n]*?)? -->[ \t]*$/gm, (marker, index: string) => blocks[Number(index)]?.html ?? marker);
      await navigator.clipboard.writeText(whole);
      notify(t("Seiteninhalt kopiert", "Page contents copied"));
    } catch (error) {
      notifyError(error);
    }
  };
  // Rarer entries of the page menu: in its list on wider screens, under
  // "Mehr …" in the phone's sheet, so its first level stays short.
  const todayEntry = !data ? null : (
    <>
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
    </>
  );
  const editEntries = !data ? null : (
    <>
      {phone && data.page.kind === "document" && editable && !data.locked && !data.encrypted && (
        <PageMenu.Item
          className="dropdown-item"
          onSelect={() =>
            setTimeout(() => document.querySelector("main .ProseMirror[contenteditable='true']")?.dispatchEvent(new CustomEvent(ARRANGE_BLOCKS_EVENT)), 60)
          }
        >
          <ArrowsDownUp />
          {t("Blöcke anordnen", "Arrange blocks")}
        </PageMenu.Item>
      )}
      {!data.encrypted && (
        <PageMenu.Item className="dropdown-item" onSelect={() => setHistory(true)}>
          <Clock />
          {t("Versionsverlauf", "Version history")}
        </PageMenu.Item>
      )}
    </>
  );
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
          officeShown={officeShown}
          missingPage={missingPage}
          pageId={pageId}
          busy={busy}
        />
        {/* Offline: a small icon instead of a banner over the page (#296),
            after a few seconds offline (#1354). */}
        <OfflineStatus online={online} />
        {/* What is only on this device (#1561), on every screen. */}
        <UnsentNote
          userId={boot.user.id}
          waiting={unsent}
          online={online}
          titleOf={titleOf}
          onOpen={(id, rowId) => {
            location.hash = pageLocationHash({ pageId: id, rowId });
          }}
        />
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
              ? t("Offline-Entwurf – wird erstellt, sobald die Verbindung zurück ist", "Offline draft – created once the connection is back")
              : t("Entwurf – wird beim ersten Schreiben erstellt", "Draft – created when you start writing")}
          </span>
        ) : screen === "page" && data ? (
          <div className="page-top-actions items-center shrink-0">
            {/* Saving and offline states cross-fade instead of switching hard.
                On phones the cloud shows only when there is something to
                report – changes on their way, an error – not while all is
                saved (nor while a page that just opened checks in). Offline
                the icon before it is the one indicator (#332). */}
            <SaveStatusBadge store={saveStatus} online={online} />
            {!recordFull && !data.encrypted && <EditedLabel updatedAt={data.page.updated_at} clock={env.clock} />}
            <PresenceAvatars users={data.present.filter((u) => u.id !== boot.user.id).slice(0, 3)} />
            {!recordFull && !signedOut && <CallButton pageId={data.page.id} self={{ id: boot.user.id, name: boot.user.name }} />}
            {/* A record as a page (#231) has its own actions above it;
                these belong to the database. */}
            {!recordFull && (<>
            {/* Who has read the page, as a facepile; its list opens on a click. */}
            <ReadersButton readers={data.readers || []} />
            {/* Reading mode itself is in the menu (Appearance & layout); while it is on,
                the way back to editing stays here. */}
            {canRead && reading && (
              <button
                className="icon-button read-mode-toggle topbar-phone-hidden active"
                title={t("Bearbeiten", "Edit") + hint("readMode")}
                aria-label={t("Bearbeiten", "Edit")}
                aria-pressed
                onClick={toggleReading}
              >
                <PencilSimple size={20} />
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
                aria-haspopup="dialog"
                aria-expanded={share}
                onClick={() => setShare(!share)}
              >
                <ShareNetwork size={15} />
                {t("Teilen", "Share")}
              </button>
            )}
            <button className="icon-button copy-link-button topbar-phone-hidden" title={t("Link kopieren", "Copy link")} aria-label={t("Link kopieren", "Copy link")} onClick={() => runWorkspaceAction(copyLink())}>
              <LinkSimple size={20} />
            </button>
            {/* The comments live in the ⋯ menu; the button shows while
                there are open ones (with their count) or the panel is open.
                Wide windows with the panel on the right: a popover first (the
                last comments, "Alle anzeigen" opens the panel); the phone and
                the comments above the text keep their direct button. */}
            {!data.encrypted && commentsShown && (comments || openComments > 0) && (
              phone || commentsAbove ? (
                <button
                  title={t("Kommentare", "Comments")}
                  aria-label={openComments ? t(`Kommentare (${openComments})`, `Comments (${openComments})`) : t("Kommentare", "Comments")}
                  className={`icon-button comments-button${comments ? " active" : ""}${openComments ? " has-count" : ""}`}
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
            <button
              className={`icon-button topbar-phone-hidden ${starred ? "starred" : ""}`}
              title={starred ? t("Aus Favoriten entfernen", "Remove from favourites") : t("Zu Favoriten", "Add to favourites")}
              aria-label={starred ? t("Favorit", "Favourite") : t("Zu Favoriten", "Add to favourites")}
              aria-pressed={starred}
              onClick={() => act({ action: "favorite", pageId: data.page.id, value: !starred })}
            >
              <Star size={20} weight={starred ? "fill" : "regular"} />
            </button>
            <PageMenu.Root
              label={t("Seitenaktionen", "Page actions")}
              sheet={sheetMenus}
              icon={<DotsThree size={24} />}
              footer={
                <PageMenu.Footer>
                  <PageEdited updatedAt={data.page.updated_at} words={data.page.kind === "document" && !data.encrypted ? readHtml : null} />
                </PageMenu.Footer>
              }
            >
              {/* The page tree's menu has the same first entries in the same
                  order. On phones the sheet's first level ends with them:
                  the rest is behind "Darstellung & Layout …" and "Mehr …". */}
              <PageMenu.First>
              {phone && (
                <>
                  {/* Phones: what the top bar leaves out. Menu items
                      (a menu takes no Tab stops), their state as
                      aria-checked; follow and favourite keep the menu
                      open so the change shows. K-Note keeps following
                      among these tiles (upstream moved it under "Mehr …"). */}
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
                      checked={starred}
                      onSelect={(e) => {
                        e.preventDefault();
                        runWorkspaceAction(act({ action: "favorite", pageId: data.page.id, value: !starred }));
                      }}
                    >
                      <Star size={22} weight={starred ? "fill" : "regular"} />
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
                  {/* While reading, the way back to writing (the top bar's
                      button is hidden on phones). */}
                  {reading && (
                    <PageMenu.Item className="dropdown-item" onSelect={toggleReading}>
                      <PencilSimple />
                      {t("Bearbeiten", "Edit")}
                    </PageMenu.Item>
                  )}
                </>
              )}
              {!sheetMenus && todayEntry}
              {/* One flat list as in Notion: the page's own actions first, then
                  how it looks (a submenu, a section of its own on a phone), then
                  lock and trash, and everything else under "More". Typing in
                  the search field filters all of it, the submenus included. */}
              <PageMenu.Item className="dropdown-item" onSelect={() => runWorkspaceAction(copyLink())}>
                <LinkSimple />
                {t("Link kopieren", "Copy link")}
              </PageMenu.Item>
              {data.page.kind === "document" && !data.encrypted && (
                <PageMenu.Item className="dropdown-item" onSelect={() => runWorkspaceAction(copyContents())}>
                  <ClipboardText />
                  {t("Seiteninhalt kopieren", "Copy page contents")}
                </PageMenu.Item>
              )}
              {mayEdit && !data.locked && !data.page.journal_date && (
                <PageMenu.Item
                  className="dropdown-item"
                  onSelect={() =>
                    runWorkspaceAction(
                      renamePage(data.page, { before: titledPages.find((p) => p.id === data.page.id)?.title ?? data.page.title, boot, act, notifyError, t }),
                    )
                  }
                >
                  <PencilSimpleLine />
                  {t("Umbenennen …", "Rename …")}
                </PageMenu.Item>
              )}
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
              <PageMenu.Item className="dropdown-item" onSelect={() => setMove(true)}>
                <ArrowRight />
                {t("Verschieben", "Move")}
              </PageMenu.Item>
              {!sheetMenus && editEntries}
              {!data.encrypted && commentsShown && (
                <PageMenu.Item className="dropdown-item" shortcut={shortcut("comments")} onSelect={() => (comments ? setComments(false) : showCommentsPanel())}>
                  <ChatCircle />
                  {openComments ? t(`Kommentare (${openComments})`, `Comments (${openComments})`) : t("Kommentare", "Comments")}
                </PageMenu.Item>
              )}
              <PageMenu.Separator className="dropdown-separator" />
              </PageMenu.First>
              <PageMenu.Sub label={t("Darstellung & Layout", "Appearance & layout")} icon={<PaintBrush />}>
                <PageMenu.Heading>{t("Schriftart", "Font style")}</PageMenu.Heading>
                <PageMenu.Group className="page-menu-tiles">
                  {(
                    [
                      ["sans", t("Standard", "Default"), "page-menu-tile-sans"],
                      ["serif", t("Serif", "Serif"), "page-menu-tile-serif"],
                      ["mono", t("Mono", "Mono"), "page-menu-tile-mono"],
                    ] as const
                  ).map(([font, name, look]) => (
                    <PageMenu.CheckboxItem
                      key={font}
                      className={`dropdown-item page-menu-tile ${look}`}
                      checked={(data.page.font || "sans") === font}
                      onSelect={(e) => {
                        e.preventDefault();
                        runWorkspaceAction(act({ action: "page.update", pageId, patch: { font } }));
                      }}
                    >
                      <span className="page-menu-tile-glyph" aria-hidden="true">Ag</span>
                      <span>{name}</span>
                    </PageMenu.CheckboxItem>
                  ))}
                </PageMenu.Group>
                <PageMenu.Separator className="dropdown-separator" />
                {canRead && (
                  <PageMenu.SwitchItem checked={reading} onChange={toggleReading} title={t("Lesemodus", "Reading mode") + hint("readMode")}>
                    <BookOpen />
                    {t("Lesemodus", "Reading mode")}
                  </PageMenu.SwitchItem>
                )}
                {data.page.kind === "document" && (
                  <PageMenu.SwitchItem checked={smallText} onChange={(on) => setSmallText(data.page.id, on)} title={t("Gilt für dieses Gerät", "Applies to this device")}>
                    <TextAa />
                    {t("Kleine Schrift", "Small text")}
                  </PageMenu.SwitchItem>
                )}
                {/* With "Seiten in voller Breite anzeigen" on (#257) every
                    page is wide for this person: the page's own switch
                    shows as on and locked, and says why. It still
                    applies for everyone else. */}
                <PageMenu.SwitchItem
                  checked={showsFullWidth(data.page.full_width, allPagesWide)}
                  disabled={allPagesWide}
                  title={
                    allPagesWide
                      ? t(
                          "Deine Einstellung „Seiten in voller Breite anzeigen“ zeigt alle Seiten in voller Breite (Einstellungen → Darstellung & Sprache).",
                          "Your setting “Show pages at full width” shows every page at full width (Settings → Appearance & language).",
                        )
                      : undefined
                  }
                  onChange={() => act({ action: "page.update", pageId, patch: { full_width: !data.page.full_width } })}
                >
                  <ArrowsOutLineHorizontal />
                  {t("Volle Breite", "Full width")}
                  {allPagesWide && <small className="dropdown-hint">{t("Deine Einstellung", "Your setting")}</small>}
                </PageMenu.SwitchItem>
                {data.page.kind === "document" && !sourceOpen && (
                  <PageMenu.SwitchItem checked={outlineOpen} onChange={setOutline} title={t("Gilt für dieses Gerät", "Applies to this device")}>
                    <ListBullets />
                    {t("Inhaltsverzeichnis", "Table of contents")}
                  </PageMenu.SwitchItem>
                )}
                {data.page.kind === "document" && !data.encrypted && (
                  <PageMenu.SwitchItem checked={!!data.page.caption_numbers} onChange={() => act({ action: "page.update", pageId, patch: { caption_numbers: !data.page.caption_numbers } })}>
                    <ListNumbers />
                    {t("Beschriftungen nummerieren", "Number captions")}
                  </PageMenu.SwitchItem>
                )}
                {/* "Kompakter Kopf" (#1078, modules/database-model/compact-header.ts):
                    stored with the database, for everyone. */}
                {data.page.kind === "database" && mayEdit && !data.locked && !recordFull && (
                  <PageMenu.SwitchItem
                    checked={compactHeaderOn(data.page, data.database?.settings)}
                    onChange={() => act(compactHeaderCommand(data.page.id, !compactHeaderOn(data.page, data.database?.settings)))}
                  >
                    <ArrowsInLineVertical />
                    {t("Kompakter Kopf", "Compact header")}
                  </PageMenu.SwitchItem>
                )}
              </PageMenu.Sub>
              {data.following !== undefined && !phone && (
                <PageMenu.Sub label={t("Benachrichtigen", "Notify me")} icon={<Bell />} value={data.following ? t("Änderungen", "Changes") : t("Aus", "Off")}>
                  <PageMenu.CheckboxItem
                    className="dropdown-item"
                    checked={data.following}
                    onSelect={() => runWorkspaceAction(act({ action: "page.follow", pageId: data.page.id, follow: true }))}
                  >
                    <BellRinging />
                    {t("Bei Änderungen", "On changes")}
                  </PageMenu.CheckboxItem>
                  <PageMenu.CheckboxItem
                    className="dropdown-item"
                    checked={!data.following}
                    onSelect={() => runWorkspaceAction(act({ action: "page.follow", pageId: data.page.id, follow: false }))}
                  >
                    <BellSlash />
                    {t("Aus", "Off")}
                  </PageMenu.CheckboxItem>
                </PageMenu.Sub>
              )}
              <PageMenu.First>
              <PageMenu.SwitchItem checked={!!data.page.locked} onChange={(locked) => act({ action: "page.update", pageId, patch: { locked } })}>
                <Lock />
                {t("Schreibgeschützt", "Read-only")}
              </PageMenu.SwitchItem>
              {/* Not while reading (#1837): back to editing first. */}
              {!reading && (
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
              )}
              <PageMenu.Separator className="dropdown-separator" />
              </PageMenu.First>
              <PageMenu.Sub label={t("Mehr", "More")} icon={<DotsThreeCircle />}>
                {sheetMenus && todayEntry}
                {sheetMenus && editEntries}
                {data.page.kind === "document" && !data.locked && !data.encrypted && (
                  <PageMenu.Item className="dropdown-item" shortcut={shortcut("present")} onSelect={startPresentation}>
                    <PresentIcon />
                    {t("Präsentieren", "Present")}
                  </PageMenu.Item>
                )}
                {presentDisplays && (data.page.kind === "document" || data.page.kind === "whiteboard") && !data.locked && !data.encrypted && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => showOnDisplay({ pageId: data.page.id, menu: true })}>
                    <Screencast />
                    {t("Auf Bildschirm zeigen …", "Show on a display …")}
                  </PageMenu.Item>
                )}
                {!data.encrypted && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => setPageExport(true)}>
                    <DownloadSimple />
                    {t("Exportieren", "Export")}
                  </PageMenu.Item>
                )}
                {data.page.kind === "folder" && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => runWorkspaceAction(downloadFolder(data.page.id))}>
                    <FileZip />
                    {t("Als ZIP herunterladen", "Download as ZIP")}
                  </PageMenu.Item>
                )}
                {!data.encrypted && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => printOpenPage()}>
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
                {data.page.kind === "document" && !data.locked && !data.encrypted && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => setSourcePage(sourceOpen ? null : data.page.id)}>
                    <MarkdownLogo />
                    {sourceOpen
                      ? t("Markdown-Ansicht schließen", "Close Markdown view")
                      : editable
                        ? t("Als Markdown bearbeiten", "Edit as Markdown")
                        : t("Als Markdown anzeigen", "View as Markdown")}
                  </PageMenu.Item>
                )}
                {!data.encrypted && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => setTemplateName(true)}>
                    <SquaresFour />
                    {t("Als Vorlage speichern", "Save as template")}
                  </PageMenu.Item>
                )}
                {data.page.kind !== "database" && !data.page.journal_date && !data.encrypted && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => setToRecord({ pageId: data.page.id })}>
                    <Table />
                    {t("In Datenbank verschieben …", "Move into database …")}
                  </PageMenu.Item>
                )}
                {data.page.kind === "document" && editable && !data.locked && !data.encrypted && !data.draft && !data.offlineNew && (
                  <TasksMenuItem readHtml={readHtml} onSelect={() => setTasksToDatabase(true)} />
                )}
                {!data.encrypted && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => openPageAliases(data.page.id)}>
                    <AliasIcon />
                    {t("Aliasse …", "Aliases …")}
                  </PageMenu.Item>
                )}
                {/* Protected pages (#950): marked by who may edit;
                    unmarking needs the space unlocked. */}
                {editable && !data.locked && !data.encrypted && PROTECTABLE_KINDS.includes(data.page.kind) && (!data.protection || data.protection.rootId === data.page.id) && (
                  <PageMenu.CheckboxItem
                    className="dropdown-item"
                    checked={!!data.page.protected_at}
                    onSelect={() => runWorkspaceAction(act({ action: "protection.page", pageId: data.page.id, protected: !data.page.protected_at }))}
                  >
                    <Key />
                    {t("Mit Passwort schützen", "Protect with password")}
                    <MenuSwitch on={!!data.page.protected_at} />
                  </PageMenu.CheckboxItem>
                )}
                {data.protection && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => runWorkspaceAction(lockProtectedNow())}>
                    <Key />
                    {t("Passwort wieder verlangen", "Ask for the password again")}
                  </PageMenu.Item>
                )}
                {/* Icon and cover not while reading (#1836). */}
                {!reading && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => setIconPicker(true)}>
                    <Flag />
                    {t("Icon ändern", "Change icon")}
                  </PageMenu.Item>
                )}
                {!data.encrypted && !reading && (
                  <PageMenu.Item className="dropdown-item" onSelect={() => setCoverPicker(true)}>
                    <ImageIcon />
                    {t("Cover ändern", "Change cover")}
                  </PageMenu.Item>
                )}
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
                    onSelect={() => showDocList({ kind: "page", id: data.page.id })}
                  >
                    <ListDashes />
                    {t("Unterseiten in der Dokumentliste", "Sub-pages in the document list")}
                  </PageMenu.Item>
                )}
                {wide && (
                  <PageMenu.Item className="dropdown-item" onSelect={openSplitSearch}>
                    <SquareSplitHorizontal />
                    {splitShown ? t("Andere Seite daneben öffnen …", "Open another page beside it …") : t("Seite daneben öffnen …", "Open a page beside it …")}
                  </PageMenu.Item>
                )}
                {data.page.kind === "document" && !sourceOpen && (
                  <PageMenu.Item className="dropdown-item" shortcut={shortcut("foldAll")} onSelect={() => foldAllSections(true)}>
                    <ArrowsInLineVertical />
                    {t("Alle Abschnitte einklappen", "Collapse all sections")}
                  </PageMenu.Item>
                )}
                {data.page.kind === "document" && !sourceOpen && (
                  <PageMenu.Item className="dropdown-item" shortcut={shortcut("unfoldAll")} onSelect={() => foldAllSections(false)}>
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
                {data.page.kind === "document" && editable && !data.locked && !data.draft && !data.encrypted && resultsRoute.availability !== "hidden" && (
                  <PageMenu.Item
                    className="dropdown-item"
                    disabled={resultsRoute.availability === "blocked"}
                    onSelect={() => window.dispatchEvent(new CustomEvent("flowplan:extract-results", { detail: { pageId: data.page.id } }))}
                  >
                    <ListChecks />
                    {t("Ergebnisse ableiten", "Extract results")}
                    {resultsRoute.availability === "blocked" && (
                      <small className="dropdown-hint">{t("KI hat keinen Zugriff auf diese Seite", "The AI has no access to this page")}</small>
                    )}
                  </PageMenu.Item>
                )}
                <PageMenu.Item className="dropdown-item" onSelect={() => openPageReview(data.page.id)}>
                  <UserCheck />
                  {t("Besitzer und Prüfung …", "Owner and review …")}
                </PageMenu.Item>
                <PageMenu.Item className="dropdown-item" onSelect={() => openPageReminder({ pageId: data.page.id, rowId: null, title: data.page.title })}>
                  <BellRinging />
                  {t("Erinnern …", "Remind me …")}
                </PageMenu.Item>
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
                      {t("Offline behalten", "Keep offline")}
                      <small className="dropdown-hint">{t("Der ganze Bereich wird offline behalten.", "The whole space is kept offline.")}</small>
                      <MenuSwitch on />
                    </PageMenu.CheckboxItem>
                  ) : (
                    <PageMenu.CheckboxItem
                      className="dropdown-item"
                      checked={offlineKeep.kept({ kind: "page", id: data.page.id })}
                      onSelect={() => runWorkspaceAction(offlineKeep.toggle({ kind: "page", id: data.page.id }, !offlineKeep.kept({ kind: "page", id: data.page.id })))}
                    >
                      <CloudCheck />
                      {t("Offline behalten", "Keep offline")}
                      <MenuSwitch on={offlineKeep.kept({ kind: "page", id: data.page.id })} />
                    </PageMenu.CheckboxItem>
                  ))}
                {/* Archive (#806): out of the tree and the search, the
                    page stays open with its banner. */}
                <PageMenu.Item
                  className="dropdown-item"
                  onSelect={() => runWorkspaceAction(act({ action: data.page.archived_at ? "page.unarchive" : "page.archive", pageId: data.page.id }))}
                >
                  <Archive />
                  {data.page.archived_at ? t("Aus dem Archiv holen", "Restore from archive") : t("Archivieren", "Archive")}
                </PageMenu.Item>
              </PageMenu.Sub>
            </PageMenu.Root>
            </>)}
          </div>
        ) : null}
      </header>
    </>
  );
}
