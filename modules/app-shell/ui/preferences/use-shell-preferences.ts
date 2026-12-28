import { setThemeBackground } from "@/modules/appearance/ui-theme-client";
import { setThemeChoice, type ThemeChoice } from "@/modules/appearance/theme";
import { setDisplayTimeZone } from "@/modules/shared/display-date";
import { setPageModeLocal, setSpacePageModes } from "@/modules/document-model/page-mode-client";
import { useProfileSwitcherWay } from "@/modules/ui/native-app";
import { receiveSidebarTabLayout, setSidebarTabsLocal } from "@/modules/chat/sidebar-tabs-pref-client";
import { setSidebarLayoutFromServer } from "../sidebar/sidebar-layout-client";
import { useAiRoute } from "@/modules/ui/ui/ai-context";
import { useState, useRef } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { onAppCacheClear as subscribeToAppCacheClear } from "@/modules/shared/swr-cache";
import type { Bootstrap } from "@/modules/shared/types";
import { setAvatarDirectory } from "@/modules/ui/ui/ui";
import { setDrawioEditor } from "@/modules/drawio/editor-session";
import { setTextSizeLocal, useTextSize } from "@/modules/appearance/text-size-pref-client";
import { textSizeOf } from "@/modules/shared/text-size-pref";
import { setAutoLinkRules } from "@/modules/editor-kit/auto-link-active";
import { setTextMenuPrefLocal } from "@/modules/documents/text-menu-pref-client";
import { setPageIconPrefLocal } from "@/modules/documents/page-icon-pref-client";
import { setExternalLinkIconLocal, useExternalLinkIcon } from "@/modules/documents/external-link-icon-pref-client";
import { primeDiscoveryPanels, setDiscoveryPanelsFromServer } from "@/modules/document-model/discovery-panels-prefs";
import { primeDiscoveryFolds, setDiscoveryFoldsFromServer } from "@/modules/document-model/discovery-folds-client";
import { setQuoteShortcutLocal } from "@/modules/documents/quote-shortcut-pref-client";
import { setNextcloudConsent } from "@/modules/nextcloud/nextcloud-consent";
import { configureVocabulary } from "@/modules/vocabulary/ui/vocabulary-store";
import { setOfficeOffer } from "@/modules/files/office-client";
import { setEmbedConsent } from "@/modules/document-model/embed-consent";
import { setFormattingToolbarLocal } from "@/modules/documents/toolbar-pref-client";
import { setToolbarLayoutFromServer } from "@/modules/documents/toolbar-layout-client";
import { primeHiddenSidebarTools, setHiddenSidebarToolsFromServer, useHiddenSidebarTools } from "@/modules/ui/sidebar-tools-pref-client";
import { setSettingsLevelFromServer } from "@/modules/settings-kit/settings-level-client";
import { primeFeatureModules, setFeatureModulesFromServer, useFeatureModules } from "@/modules/feature-modules/feature-modules-client";
import { moduleShownIn, type FeatureModule } from "@/modules/instance/feature-modules";
import { placeShownIn, type WorkspacePlace } from "@/modules/workspaces/workspace-navigation";
import { setMotionPrefLocal, useMotionPref } from "@/modules/ui/motion-pref-client";
import { setCornersLocal, useCorners } from "@/modules/ui/corners-pref-client";
import { cornersOf } from "@/modules/shared/corners-pref";
import { motionPrefOf } from "@/modules/shared/motion-pref";
import { setFullWidthPagesLocal, useFullWidthPages } from "@/modules/document-model/page-width-pref-client";
import { setCommentMarginLocal } from "@/modules/comments/comment-margin-pref-client";
import { setStrikeDoneTasksLocal, useStrikeDoneTasks } from "@/modules/documents/done-strike-pref-client";
import { DONE_TASKS_PLAIN_CLASS } from "@/modules/ui/done-strike-pref";
import { setWhiteboardCanvasLocal } from "@/modules/whiteboards/whiteboard-canvas-pref-client";
import { setPageOpenLocal } from "@/modules/database-model/page-open-pref-client";
import { setNotificationSoundLocal } from "@/modules/notifications/notification-sound-client";
import { setTaskDoneSoundLocal } from "@/modules/notifications/task-done-sound-client";
import { primeClockPref, reportDeviceClock, setClockPrefLocal } from "@/modules/ui/clock";
import { setPageCommentsLocal, setSubpageListLocal, usePageCommentsPlace } from "@/modules/ui/page-layout-prefs-client";
import { useClockVersion } from "@/modules/ui/use-clock";
import { setFoldedGroupsLocal } from "@/modules/tasks/my-tasks-folded-client";
import { setPostponeOptionsLocal } from "@/modules/tasks/postpone-options-client";
import { setStartScreenLocal } from "@/modules/ui/start-screen-client";
import { fullWidthPagesOf } from "@/modules/document-model/page-width-pref";
import { HIDE_EXTERNAL_LINK_ICON_CLASS } from "@/modules/document-model/external-link-icon-pref";
import { setUpdateNotesLevelLocal } from "@/modules/instance/update-notes-client";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellEnvironment } from "../use-shell-environment";
export function useShellPreferences({ core, env }: { core: PageDataState; env: ShellEnvironment }) {
  "use no memo";
  const { boot, data, signedOut } = core;
  const { setClock } = env;
  const [dark, setDark] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>("system");
  // Apply the latest server policy before paint, never in a shared server
  // render. Refresh time labels even when only this setting changed.
  const zone = boot.instance?.displayTimeZone;
  useLayoutSync(() => {
    if (!globalThis.window) return;
    setDisplayTimeZone(zone);
    setClock(Date.now());
    return () => setDisplayTimeZone(null);
  }, [zone, setClock]);
  // The workspace's automatic link rules (#202) for every editor; set while
  // rendering so editors created in this render already have them.
  setAutoLinkRules(boot.linkRules);
  // The panels below pages and records (#1015, modules/shared/discovery-panels.ts):
  // from the first bootstrap before anything renders – a panel turned off
  // is never loaded – later ones in the effect.
  primeDiscoveryPanels(boot.discoveryPanels);
  // "Verwandte Seiten" / "Verlinkt von" folded below pages (#1201,
  // modules/shared/discovery-folds.ts): folded from the first render.
  primeDiscoveryFolds(boot.discoveryFolds);
  // Switched-off features (#378, modules/instance/feature-modules.ts): taken from the
  // first bootstrap before anything renders, later ones in the effect. The
  // entry points ask `featureShown`; with the AI off its status is left out of
  // the interface (the AI settings still see it in `boot`).
  primeFeatureModules(boot.modules);
  const { effective: hiddenModules, off: offModules } = useFeatureModules(boot.modules);
  const featureShown = (module: FeatureModule | undefined) => moduleShownIn(hiddenModules, module);
  // Comments hidden (#794): no button, panel, shortcut or command for them.
  const commentsShown = featureShown("comments");
  const commentsShownRef = useRef(commentsShown);
  // "Seitenkommentare: über dem Text" (#1282, modules/shared/page-layout-prefs.ts): the
  // page's comments below its properties instead of the panel; the speech
  // bubble opens them there (commentsReveal, modules/app-shell/ui/page-view/use-side-panels.ts)
  // and a comment's notification opens the page with them open (commentsNoted).
  const commentsAbove = usePageCommentsPlace() === "above";
  const [commentsReveal, setCommentsReveal] = useState(0);
  const [commentsNoted, setCommentsNoted] = useState<string | null>(null);
  // The symbols this person hid from the sidebar's bottom row (#589,
  // modules/shared/sidebar-tools-pref.ts): from the first bootstrap before anything
  // renders, later ones in the effect.
  primeHiddenSidebarTools(boot.hiddenSidebarTools);
  const hiddenTools = useHiddenSidebarTools();
  // The sidebar's places the workspace does without (#564,
  // modules/workspaces/workspace-navigation.ts): their entries go, their screens still
  // open from links.
  const placeShown = (place: WorkspacePlace | undefined) => placeShownIn(boot.navigation, place);
  const uiAi = featureShown("ai") ? boot.ai : undefined;
  // "Animationen" (#260, modules/shared/motion-pref.ts): data-motion on <html>, which
  // menus and dialogs outside the app's root follow; the root carries it
  // too, so the server-rendered first paint has it. Gone when the app is left.
  useSubscription(() => {
    setMotionPrefLocal(boot.motion);
    return () => { delete document.documentElement.dataset.motion; };
  }, [boot.motion]);
  const motion = useMotionPref(motionPrefOf(boot.motion));
  // "Ecken" (#1374, modules/shared/corners-pref.ts): data-corners on <html> and the
  // app's root, as "Animationen" above. Gone when the app is left.
  useSubscription(() => {
    setCornersLocal(boot.corners);
    return () => { delete document.documentElement.dataset.corners; };
  }, [boot.corners]);
  const corners = useCorners(cornersOf(boot.corners));
  // The theme's page background on <html> (docs/specs/themes.md), for the
  // apps' start screen. Gone when the app is left.
  useSubscription(() => {
    setThemeBackground(boot.uiTheme?.background);
    return () => setThemeBackground(null);
  }, [boot.uiTheme]);
  // "Textgröße" (#857, modules/shared/text-size-pref.ts): the factor of this person's
  // text size as a style element (modules/appearance/ui/text-size-style.tsx); from the
  // bootstrap until the browser's copy is set, so the first paint has it.
  // Gone with the app.
  const textSize = useTextSize(textSizeOf(boot.textSize));
  // "Seiten in voller Breite anzeigen" (#257, modules/document-model/page-width-pref.ts): every
  // page at full width for this person; from the bootstrap until the
  // browser's copy is set, so the first paint has the width.
  const allPagesWide = useFullWidthPages(fullWidthPagesOf(boot.fullWidthPages));
  // "Uhrzeit" (#986, modules/ui/clock.ts): times of day in 24 or 12 hours, from the
  // first bootstrap before anything renders; a change (the settings, the
  // app's device clock) renders the workspace again.
  primeClockPref(boot.clock);
  useClockVersion();
  // The due groups folded in My tasks (#961, modules/shared/my-tasks-folded.ts); as
  // text, so an unchanged list in a new bootstrap changes nothing.
  const myTasksFolded = (boot.myTasksFolded || []).join("\n");
  // The postpone options of My tasks (#1031, modules/shared/postpone-options.ts); as
  // text, like the folded groups.
  const postponeKey = JSON.stringify(boot.postponeOptions ?? null);
  // Inside the iPhone, iPad and Android app: the app's profiles from the
  // workspace menu and a long press on the own account row (modules/ui/native-app.ts).
  const profileSwitcher = useProfileSwitcherWay();
  // Keep unsaved local choices when an unrelated bootstrap field changes.
  const appliedPreferences = useRef<{ boot: Bootstrap; myTasksFolded: string; postponeKey: string } | null>(null);
  useSubscription(() => {
    if (signedOut) return () => {};
    const previous = appliedPreferences.current;
    // "Menü bei Textauswahl" (#200): the editors' text menus read it.
    // "Seitensymbol" (#214): the page header reads it.
    // "Neuigkeiten nach Updates" (#223): the settings read it.
    // "Symbol bei externen Links" (#217, modules/document-model/external-link-icon-pref.ts): off
    // puts a class on <html> that hides the arrow everywhere in the app;
    // gone again when the app is left (published pages keep the arrow).
    if (!previous || previous.boot.textMenu !== boot.textMenu) setTextMenuPrefLocal(boot.textMenu);
    if (!previous || previous.boot.pageIcon !== boot.pageIcon) setPageIconPrefLocal(boot.pageIcon);
    if (!previous || previous.boot.updateNotes?.level !== boot.updateNotes?.level) setUpdateNotesLevelLocal(boot.updateNotes?.level);
    if (!previous || previous.boot.externalLinkIcon !== boot.externalLinkIcon) setExternalLinkIconLocal(boot.externalLinkIcon);
    if (!previous || previous.boot.discoveryPanels !== boot.discoveryPanels) setDiscoveryPanelsFromServer(boot.discoveryPanels);
    if (!previous || previous.boot.discoveryFolds !== boot.discoveryFolds) setDiscoveryFoldsFromServer(boot.discoveryFolds);
    // "`>` erzeugt" (#230, modules/shared/quote-shortcut-pref.ts): the editor's "> " rule.
    // "Formatierungsleiste" (#235): the editors read it.
    // The settings level (#294): Settings shows what is up to it.
    if (!previous || previous.boot.quoteShortcut !== boot.quoteShortcut) setQuoteShortcutLocal(boot.quoteShortcut);
    if (!previous || previous.boot.formattingToolbar !== boot.formattingToolbar) setFormattingToolbarLocal(boot.formattingToolbar);
    if (!previous || previous.boot.toolbarLayout !== boot.toolbarLayout || previous.boot.toolbarLayoutDefault !== boot.toolbarLayoutDefault || previous.boot.toolbarLayoutCustom !== boot.toolbarLayoutCustom) setToolbarLayoutFromServer(boot.toolbarLayout, boot.toolbarLayoutDefault, boot.toolbarLayoutCustom);
    if (!previous || previous.boot.settingsLevel !== boot.settingsLevel) setSettingsLevelFromServer(boot.settingsLevel);
    if (!previous || previous.boot.modules !== boot.modules) setFeatureModulesFromServer(boot.modules);
    if (!previous || previous.boot.hiddenSidebarTools !== boot.hiddenSidebarTools) setHiddenSidebarToolsFromServer(boot.hiddenSidebarTools);
    if (!previous || previous.boot.textSize !== boot.textSize) setTextSizeLocal(boot.textSize);
    if (!previous || previous.boot.fullWidthPages !== boot.fullWidthPages) setFullWidthPagesLocal(boot.fullWidthPages);
    // "Textkommentare: am Rand / unter dem Dokument" (#387, modules/comments/comment-margin-pref.ts).
    // "Whiteboard-Fläche: folgt dem Farbschema / immer hell" (#399, modules/shared/whiteboard-canvas-pref.ts).
    // "Seiten öffnen zum" (#938, modules/shared/page-mode.ts): the person's choice and the spaces' defaults.
    // "Ton bei neuen Benachrichtigungen" (#401, modules/shared/notification-sound.ts).
    // "Ton beim Abhaken von Aufgaben" (#960, modules/notifications/task-done-sound.ts).
    if (!previous || previous.boot.commentMargin !== boot.commentMargin) setCommentMarginLocal(boot.commentMargin);
    // "Unterseiten-Liste" (#1283) and "Seitenkommentare" (#1282, modules/shared/page-layout-prefs.ts).
    if (!previous || previous.boot.subpageList !== boot.subpageList) setSubpageListLocal(boot.subpageList);
    if (!previous || previous.boot.pageComments !== boot.pageComments) setPageCommentsLocal(boot.pageComments);
    if (!previous || previous.boot.strikeDoneTasks !== boot.strikeDoneTasks) setStrikeDoneTasksLocal(boot.strikeDoneTasks);
    if (!previous || previous.boot.whiteboardCanvas !== boot.whiteboardCanvas) setWhiteboardCanvasLocal(boot.whiteboardCanvas);
    if (!previous || previous.boot.pageOpen !== boot.pageOpen) setPageOpenLocal(boot.pageOpen);
    if (!previous || previous.boot.pageMode !== boot.pageMode) setPageModeLocal(boot.pageMode);
    if (!previous || previous.boot.spaces !== boot.spaces) setSpacePageModes(boot.spaces);
    if (!previous || previous.boot.notificationSound !== boot.notificationSound) setNotificationSoundLocal(boot.notificationSound);
    if (!previous || previous.boot.taskDoneSound !== boot.taskDoneSound) setTaskDoneSoundLocal(boot.taskDoneSound);
    if (!previous || previous.boot.clock !== boot.clock) setClockPrefLocal(boot.clock);
    // The device's clock for texts without a request (#1276): reported once
    // per session when it differs from what the server knows.
    if (!boot.user.demo && (!previous || previous.boot.deviceHours24 !== boot.deviceHours24))
      reportDeviceClock(boot.deviceHours24, (hours24) =>
        fetch("/api/me/device-clock", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hours24 }) }),
      );
    // Google embeds (#1095, modules/document-model/embed-consent.ts): allowed, and "always load".
    if (!previous || previous.boot.instance?.googleEmbeds !== boot.instance?.googleEmbeds || previous.boot.googleEmbedsAuto !== boot.googleEmbedsAuto)
      setEmbedConsent({ google: boot.instance?.googleEmbeds !== false, always: !!boot.googleEmbedsAuto, account: true });
    if (!previous || previous.boot.instance?.nextcloudServers !== boot.instance?.nextcloudServers || previous.boot.nextcloudEmbedsAuto !== boot.nextcloudEmbedsAuto)
      setNextcloudConsent({ servers: boot.instance?.nextcloudServers ?? [], always: !!boot.nextcloudEmbedsAuto, account: true });
    // Sidebar tabs (modules/chat/sidebar-tabs-pref-client.ts): on or stacked, and their layout.
    if (!previous || previous.boot.sidebarTabs !== boot.sidebarTabs) setSidebarTabsLocal(boot.sidebarTabs);
    if (!previous || previous.boot.sidebarTabLayout !== boot.sidebarTabLayout) receiveSidebarTabLayout(boot.sidebarTabLayout);
    // The person's sidebar (modules/app-shell/ui/sidebar/sidebar-layout-client.ts).
    if (!previous || previous.boot.sidebarLayout !== boot.sidebarLayout) setSidebarLayoutFromServer(boot.sidebarLayout);
    if (!previous || previous.myTasksFolded !== myTasksFolded) setFoldedGroupsLocal(myTasksFolded ? myTasksFolded.split("\n") : []);
    if (!previous || previous.postponeKey !== postponeKey) setPostponeOptionsLocal(JSON.parse(postponeKey));
    // "Beim Öffnen auf dem Handy" (modules/shared/start-screen.ts): the settings show it.
    if (!previous || previous.boot.startScreen !== boot.startScreen) setStartScreenLocal(boot.startScreen);
    // Vocabulary terms marked in texts (#1799, modules/vocabulary/ui/vocabulary-store.ts):
    // nothing is loaded where there is no vocabulary to read.
    if (!previous || previous.boot.vocabulary !== boot.vocabulary || previous.boot.workspace.id !== boot.workspace.id || previous.boot.vocabularyMarks !== boot.vocabularyMarks)
      configureVocabulary({ workspaceId: boot.vocabulary ? boot.workspace.id : null, marks: boot.vocabularyMarks !== false });
    appliedPreferences.current = { boot, myTasksFolded, postponeKey };
    return subscribeToAppCacheClear(() => {
      appliedPreferences.current = null;
    });
  }, [boot, myTasksFolded, postponeKey, signedOut]);
  // Editing office files (#1664, modules/files/office-client.ts): what the
  // instance's office server opens; nothing once the app is left.
  const officeOffer = boot.instance?.office ?? null;
  useSubscription(() => {
    setOfficeOffer(officeOffer);
    return () => setOfficeOffer(null);
  }, [officeOffer]);
  const linkIcon = useExternalLinkIcon();
  useSubscription(() => {
    const root = document.documentElement;
    root.classList.toggle(HIDE_EXTERNAL_LINK_ICON_CLASS, !linkIcon);
    return () => root.classList.remove(HIDE_EXTERNAL_LINK_ICON_CLASS);
  }, [linkIcon]);
  // "Erledigte Aufgaben durchstreichen" off (#458): done tasks only ticked.
  const strikeDone = useStrikeDoneTasks();
  useSubscription(() => {
    const root = document.documentElement;
    root.classList.toggle(DONE_TASKS_PLAIN_CLASS, !strikeDone);
    return () => root.classList.remove(DONE_TASKS_PLAIN_CLASS);
  }, [strikeDone]);
  // The draw.io editor the documents' blocks open (modules/drawio/editor-session.ts).
  setDrawioEditor(boot.instance?.drawio);
  // "Mit KI zusammenfassen" in the page menu: on the server, or in the apps
  // on Apple devices on the device – there also in encrypted spaces.
  const summaryRoute = useAiRoute("summarize", data?.page.id, { status: uiAi || null, encrypted: !!data?.encrypted });
  // "Titel mit KI vorschlagen" (#805): the page menu and the chip next to a
  // file-like title (modules/documents/ui/page-chrome.tsx). Not for encrypted pages:
  // the server builds the prompt from the stored content.
  const titleRoute = useAiRoute("titles", data?.page.id, { status: uiAi || null, encrypted: !!data?.encrypted });
  const resultsRoute = useAiRoute("actions", data?.page.id, { status: uiAi || null, encrypted: !!data?.encrypted, enabled: false });
  // Profile pictures for every Avatar below, from the current member list.
  setAvatarDirectory([...boot.members, boot.user]);
  // The command switches to the other look and keeps it.
  function toggleTheme() {
    chooseTheme(dark ? "light" : "dark");
  }
  function chooseTheme(choice: ThemeChoice) {
    setTheme(choice);
    setDark(setThemeChoice(choice));
  }
  return { dark, setDark, theme, setTheme, zone, hiddenModules, offModules, featureShown, commentsShown, commentsShownRef, commentsAbove, commentsReveal, setCommentsReveal, commentsNoted, setCommentsNoted, hiddenTools, placeShown, uiAi, motion, corners, textSize, allPagesWide, profileSwitcher, summaryRoute, titleRoute, resultsRoute, toggleTheme, chooseTheme };
}
export type ShellPreferences = ReturnType<typeof useShellPreferences>;
