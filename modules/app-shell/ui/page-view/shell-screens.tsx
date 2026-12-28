import { pageLocationHash } from "@/modules/ui/page-location";
import { shortcutHint } from "@/modules/ui/keymap";
import { CollectionView } from "@/modules/search/ui/collection-view";
import { EnvelopeSimple, X } from "@phosphor-icons/react";
import { useCallback, useSyncExternalStore } from "react";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useT } from "@/modules/i18n/ui/i18n";
import { RoutePendingPlaceholder } from "../route-pending";
import HomeScreen from "@/modules/home/ui/home";
import { PageGraph } from "@/modules/documents/ui/page-graph";
import { AllCalendars, FolderTargetDialog, Inbox, TagView, TrashView, BrowseScreen, MediaLibrary, MediaTargetDialog, LibraryView, LibraryHome, SubspaceOverview, StudyScreen, StudyAiCards, StudyFocus, Settings, ChatView, MailView, MeetingScreen, MyTasks, OfficeScreen } from "../lazy-views";
import { runWorkspaceAction } from "../background-tasks";
import { openQuickCapture } from "../open-quick-capture";
import { useDescribeStep } from "@/modules/settings-kit/ui/history-buttons";
import type { ThemeChoice } from "@/modules/appearance/theme";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { SettingsFrame } from "@/modules/settings-kit/ui/settings-frame";
import { Button, EmptyState } from "@/modules/ui/ui/ui-kit";
import { PageScreen } from "./page-screen";
import type { ShellModel } from "../shell-model";
// The start page's search hint, hidden for good with its × (#1374): per
// person in this browser, read after hydration (the server shows it).
const hintListeners = new Set<() => void>();
const hintsHiddenHere = new Set<string>();
function onHintHidden(listener: () => void) {
  hintListeners.add(listener);
  return () => {
    hintListeners.delete(listener);
  };
}
function hintHidden(key: string) {
  if (hintsHiddenHere.has(key)) return true;
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function HomeSearchHint({ userId, keys }: { userId: string; keys: string }) {
  const t = useT();
  const key = `flowplan.home-search-hint-hidden:${userId}`;
  const hidden = useSyncExternalStore(
    onHintHidden,
    () => hintHidden(key),
    () => false,
  );
  if (hidden) return null;
  const hide = () => {
    hintsHiddenHere.add(key);
    try {
      localStorage.setItem(key, "1");
    } catch {}
    for (const listener of hintListeners) listener();
  };
  return (
    <div className="home-footnote home-search-hint">
      <span className="kbd-hint">{t(`${keys} zum schnellen Finden`, `${keys} to find things fast`)}</span>
      <button type="button" className="icon-button" aria-label={t("Hinweis ausblenden", "Hide hint")} title={t("Hinweis ausblenden", "Hide hint")} onClick={hide}>
        <X size={12} />
      </button>
    </div>
  );
}

export function ShellScreens({ shell, settingsDialog }: { shell: ShellModel; settingsDialog: boolean }) {
  "use no memo";
  const { addPageFlow, addressNav, core, dialogs, env, frames, navigation, pageOpening, places, prefs, shortcutActions, sidebarModel, sidebarPlaces, sidebarTabState, spaceTree, view } = shell;
  const { addPage, createLibraryPage, newBlankPage, setFileUploadDialog } = addPageFlow;
  const { switchWorkspace } = addressNav;
  const { act, boot, markTasksSeen, mutate, notify, notifyError, pageId, refresh, refreshInBackground, routeSettled, screen, setBoot } = core;
  const { aiCards, customizeHome, setAiCards, setCapture, setShare, setSpaceManager, setStudyDeck, studyDeck } = dialogs;
  const { clock, locale, t } = env;
  const { keyHints, mac } = frames;
  const { deleteCollection, duplicateCollection, go, openPageByClick } = navigation;
  const { openPage } = pageOpening;
  const { chatPlace, collectionId, libraryPlace, mailPlace, meetingId, officeFile, officeTitle, setCollectionDraft, setNewSubspace, subspaceId } = places;
  const { chooseTheme, dark, theme } = prefs;
  const { describeStep } = shortcutActions;
  // The settings' callbacks, stable: the settings are memoised and render
  // again only when their data changes, not with every render of the app.
  const settingsLive = useLiveRef({ switchWorkspace, chooseTheme });
  const settingsExit = useCallback((id: string | null) => {
    if (id) return settingsLive.current?.switchWorkspace(id);
    window.location.assign("/");
  }, [settingsLive]);
  const settingsTheme = useCallback((choice: ThemeChoice) => settingsLive.current?.chooseTheme(choice), [settingsLive]);
  const describePlace = useDescribeStep() ?? describeStep;
  const { openAddedWorkspace, openNotification, unreadNotifications } = sidebarModel;
  const { chatCtx, mailCtx, meetingCtx, meetingDatabases } = sidebarPlaces;
  const { calendarShown, chatShown, meetingsShown } = sidebarTabState;
  const { openSubspace } = spaceTree;
  const { activePages, canCreate, librarySpace, manageableSpaces } = view;
  return (
    <>
      {screen === "home" && !routeSettled && <RoutePendingPlaceholder />}
      {screen === "home" && (
        <HomeScreen
          boot={boot}
          pages={activePages}
          clock={clock}
          canCreate={canCreate}
          customize={customizeHome}
          openPage={(id, target) => runWorkspaceAction(openPage(id, target))}
          addPage={(kind) => (!kind || kind === "document" ? runWorkspaceAction(newBlankPage()) : addPage(kind))}
          openCapture={() => openQuickCapture(setCapture)}
          go={go}
          mutate={mutate}
          notify={notify}
          notifyError={notifyError}
          onHome={(home) => setBoot((b) => ({ ...b, home }))}
          footnote={
            // The search's shortcut as a small hint, gone for good with its × (#1374).
            keyHints.visible && shortcutHint("search", mac) ? <HomeSearchHint userId={boot.user.id} keys={shortcutHint("search", mac)} /> : null
          }
        />
      )}
      <PageScreen shell={shell} />
      {screen === "trash" && (
        <TrashView
          boot={boot}
          act={act}
          clock={clock}
          locale={locale}
          onOpenRecord={(pageId, rowId) => runWorkspaceAction(openPage(pageId, { pageId, rowId }))}
          onPurgeSpace={(space) => setSpaceManager({ space, purge: true })}
          onReload={() => refresh({ page: false })}
        />
      )}
      {screen === "browse" && <BrowseScreen workspaceId={boot.workspace.id} spaces={boot.spaces} members={boot.members} clock={clock} />}
      {screen === "study" && <StudyScreen workspaceId={boot.workspace.id} userId={boot.user.id} spaces={boot.spaces} onOpenPage={(id) => runWorkspaceAction(openPage(id))} />}
      {studyDeck && <StudyFocus key={studyDeck.pageId} pageId={studyDeck.pageId} title={studyDeck.title || t("Lernen", "Study")} onClose={() => setStudyDeck(null)} />}
      {aiCards && (
        <StudyAiCards open onClose={() => setAiCards(null)} workspaceId={boot.workspace.id} spaces={boot.spaces} start={aiCards} onOpenPage={(id) => runWorkspaceAction(openPage(id))} />
      )}
      {screen === "media" && (
        <MediaLibrary
          workspaceId={boot.workspace.id}
          act={act}
          onOpen={(id) => runWorkspaceAction(openPage(id))}
          onOpenTrash={() => go("trash")}
          onUpload={canCreate ? () => setFileUploadDialog(true) : undefined}
          renderTarget={(props) => <MediaTargetDialog {...props} spaces={boot.spaces} pages={activePages} />}
          renderFolderTarget={activePages.some((p) => p.kind === "folder") ? (props) => <FolderTargetDialog {...props} spaces={boot.spaces} pages={activePages} /> : undefined}
        />
      )}
      {screen === "subspace" &&
        (() => {
          const sub = subspaceId ? boot.spaces.find((sp) => sp.id === subspaceId && !sp.deleted_at) : undefined;
          if (!sub) return <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Unterbereich nicht verfügbar.", "Sub-space not available.")}</div>;
          const manage = manageableSpaces.has(sub.id);
          return (
            <SubspaceOverview
              key={sub.id}
              space={sub}
              spaces={boot.spaces}
              pages={activePages}
              taxonomy={boot.taxonomy}
              members={boot.members}
              clock={clock}
              canEdit={canCreate}
              canManage={manage}
              onOpenPage={(id) => openPageByClick(id)}
              onOpenSpace={openSubspace}
              onNewPage={() => addPage("document", null, sub.id)}
              onNewSubspace={() => setNewSubspace({ id: sub.id, name: sub.name })}
              onSettings={() => setSpaceManager({ space: sub })}
              act={act}
            />
          );
        })()}
      {screen === "library" && !libraryPlace && (
        <LibraryHome
          spaces={boot.spaces}
          pages={activePages}
          userId={boot.user.id}
          workspaceId={boot.workspace.id}
          visits={boot.recentVisits || []}
          clock={clock}
          manageable={manageableSpaces}
          workspaceOwner={boot.workspace.role === "owner"}
          onManageShelf={(space) => setSpaceManager({ space })}
        />
      )}
      {screen === "library" &&
        libraryPlace &&
        (librarySpace ? (
          <LibraryView
            space={librarySpace}
            pages={activePages}
            bookId={libraryPlace?.bookId ?? null}
            chapterId={libraryPlace?.chapterId ?? null}
            workspaceId={boot.workspace.id}
            visits={boot.recentVisits || []}
            clock={clock}
            canEdit={canCreate}
            onCreate={(parentId, title) => createLibraryPage(librarySpace.id, parentId, title)}
            onRename={(pageId, title) => act({ action: "page.update", pageId, patch: { title } })}
            userId={boot.user.id}
            manage={manageableSpaces.has(librarySpace.id)}
            workspaceOwner={boot.workspace.role === "owner"}
            onManageShelf={() => setSpaceManager({ space: librarySpace })}
            onShareBook={(id) =>
              runWorkspaceAction(openPage(id, { pageId: id, edit: true }).then(() => setShare(true)))
            }
          />
        ) : (
          <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Bibliothek nicht verfügbar.", "Library not available.")}</div>
        ))}
      {screen === "collection" && collectionId && (
        <CollectionView
          boot={boot}
          collectionId={collectionId}
          onOpen={(id) => runWorkspaceAction(openPage(id))}
          onEdit={(c) => setCollectionDraft(c)}
          onDuplicate={(c) => runWorkspaceAction(duplicateCollection(c))}
          onDelete={(c) => runWorkspaceAction(deleteCollection(c))}
        />
      )}
      {screen === "tags" && (
        <TagView
          boot={boot}
          pages={activePages}
          onOpen={(id) => runWorkspaceAction(openPage(id))}
          onError={notifyError}
          act={act}
        />
      )}
      {screen === "graph" && (
        <PageGraph
          workspaceId={boot.workspace.id}
          currentId={pageId}
          onOpen={(id, rowId) => (rowId ? (location.hash = pageLocationHash({ pageId: id, rowId })) : runWorkspaceAction(openPage(id)))}
          onError={notifyError}
        />
      )}
      {screen === "tasks" && (
        <MyTasks
          workspaceId={boot.workspace.id}
          workspaces={boot.workspaces}
          onOpen={(pageId, rowId) => {
            location.hash = rowId ? `page=${pageId}&row=${rowId}` : `page=${pageId}`;
          }}
          onError={notifyError}
          onChanged={refreshInBackground}
          onSeen={markTasksSeen}
        />
      )}
      {screen === "chat" && chatPlace && (chatShown || chatPlace.channelId) && <ChatView ctx={chatCtx} place={chatPlace} />}
      {screen === "mail" && mailPlace && mailCtx && <MailView ctx={mailCtx} place={mailPlace} />}
      {screen === "mail" && !mailCtx && (
        <EmptyState
          icon={<EnvelopeSimple />}
          title={t("Der Mail-Client ist ausgeschaltet", "The mail client is switched off")}
          text={
            boot.user.isAdmin
              ? t("Schalte ihn für diese Instanz ein, dann verbindet jede Person ihre eigenen Mailkonten.", "Switch it on for this instance, then everyone connects their own mail accounts.")
              : t("Auf dieser Instanz gibt es ihn nicht. Einschalten kann ihn deine Administration.", "This instance does not have it. Your administrators can switch it on.")
          }
          action={
            boot.user.isAdmin && (
              <Button variant="primary" onClick={() => (location.hash = settingsHash({ area: "admin", section: "general", anchor: "mail-client" }))}>
                {t("Mail-Client einschalten …", "Switch on the mail client …")}
              </Button>
            )
          }
        />
      )}
      {screen === "meetings" && (meetingsShown || meetingId) && (
        <MeetingScreen
          ctx={meetingCtx}
          selected={meetingId}
          databases={meetingDatabases}
          navigate={(hash) => {
            location.hash = hash;
          }}
          openPage={(pageId) => {
            location.hash = pageLocationHash({ pageId });
          }}
        />
      )}
      {screen === "meetings" && !meetingsShown && !meetingId && (
        <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Meetings sind in diesem Arbeitsbereich ausgeschaltet.", "Meetings are switched off in this workspace.")}</div>
      )}
      {screen === "office" && officeFile && (
        <OfficeScreen key={officeFile} fileId={officeFile} me={{ id: boot.user.id, name: boot.user.name }} dark={dark} onTitle={officeTitle} />
      )}
      {screen === "calendars" &&
        (calendarShown ? (
          <AllCalendars
            key={boot.workspace.id}
            workspaceId={boot.workspace.id}
            userId={boot.user.id}
            meetings={meetingsShown}
            navigate={(hash) => {
              location.hash = hash;
            }}
          />
        ) : (
          <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">
            {boot.workspace.guest
              ? t("„Alle Kalender“ gibt es nur für Mitglieder. Kalender auf Seiten, die mit dir geteilt sind, öffnest du dort.", "“All calendars” is for members only. Calendars on pages shared with you open there.")
              : t("Der Kalender ist in diesem Arbeitsbereich ausgeschaltet.", "The calendar is switched off in this workspace.")}
          </div>
        ))}
      {screen === "chat" && chatPlace && !chatShown && !chatPlace.channelId && (
        <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Der Chat ist in diesem Arbeitsbereich ausgeschaltet.", "Chat is switched off in this workspace.")}</div>
      )}
      {screen === "inbox" && (
        <div className="utility-content inbox-screen">
          <Inbox
            notifications={boot.notifications}
            more={!!boot.notificationsMore}
            unread={unreadNotifications}
            members={boot.members}
            workspaces={boot.workspaces}
            clock={clock}
            locale={locale}
            act={act}
            onOpen={openNotification}
            onWorkspace={(n, id, hash) => runWorkspaceAction(openAddedWorkspace(n, id, hash))}
            onRefresh={() => refresh({ page: false })}
          />
        </div>
      )}
      {screen === "settings" && (
        <SettingsFrame wide={settingsDialog}>
          <Settings
            key={boot.workspace.id}
            onWorkspaceExit={settingsExit}
            onRefresh={refresh}
            boot={boot}
            mutate={mutate}
            onError={notifyError}
            theme={theme}
            setTheme={settingsTheme}
            describePlace={describePlace}
          />
        </SettingsFrame>
      )}
    </>
  );
}
