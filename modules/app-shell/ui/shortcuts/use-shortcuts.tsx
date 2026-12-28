import { foldAllSections } from "@/modules/ui/heading-folds";
import { findSection, parseSettingsHash } from "@/modules/settings-kit/settings-sections";
import { isSettingsOverview } from "@/modules/settings-kit/settings-back";
import { goBack, goForward, rememberedTitle } from "@/modules/settings-kit/history-nav";
import type { StepLook } from "@/modules/settings-kit/ui/history-buttons";
import { parsePageLocation } from "@/modules/ui/page-location";
import { SubspaceIcon } from "@/modules/workspaces/ui/space-appearance";
import { type PlaceLook } from "../frame-tabs";
import { type ShortcutAction } from "@/modules/ui/keymap";
import { LIBRARY_HOME, parseLibraryHash } from "@/modules/document-model/library";
import { Tag as TagIcon, Cards, CheckSquare, House, Bell, Trash, GearSix, ImageSquare, Graph, CalendarCheck, CalendarDots, FolderSimple, Books, ChatsCircle, EnvelopeSimple, FileText } from "@phosphor-icons/react";
import { aiUsable } from "@/modules/ai/client";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { PageIcon } from "@/modules/ui/ui/ui";
import { printPage } from "@/modules/ui/ui/print-page";
import { requestPrint } from "@/modules/import-export/ui/print-dialog";
import { conversationTitle } from "@/modules/chat/chat-client";
import { knownConversation as knownChat } from "@/modules/chat/ui/chat-store";
import { openQuickCapture } from "../open-quick-capture";
import type { PageDataState } from "../shell-data/use-page-data";
import type { ShellDialogs } from "../dialogs/use-shell-dialogs";
import type { DocListPlace } from "../use-doc-list-place";
import type { ShellEnvironment } from "../use-shell-environment";
import type { ShellFrames } from "../frames/use-shell-frames";
import type { JournalOpeners } from "../journal/use-journal-openers";
import type { Navigation } from "../navigation/use-navigation";
import type { NewPageDraft } from "../new-page/use-new-page-draft";
import type { OpenPageView } from "../page-view/use-open-page-view";
import type { PaletteHandleState } from "../use-palette-handle";
import type { Places } from "../navigation/use-places";
import type { ShellPreferences } from "../preferences/use-shell-preferences";
import type { ShortcutState } from "./use-shortcut-state";
import type { SidePanels } from "../page-view/use-side-panels";
import type { WorkspaceView } from "../shell-data/use-workspace-view";
export function useShortcuts({ core, dialogs, docListPlace, env, frames, journalOpeners, navigation, newPageDraft, pageView, paletteHandle, places, prefs, shortcutState, sidePanels, view }: { core: PageDataState; dialogs: ShellDialogs; docListPlace: DocListPlace; env: ShellEnvironment; frames: ShellFrames; journalOpeners: JournalOpeners; navigation: Navigation; newPageDraft: NewPageDraft; pageView: OpenPageView; paletteHandle: PaletteHandleState; places: Places; prefs: ShellPreferences; shortcutState: ShortcutState; sidePanels: SidePanels; view: WorkspaceView }) {
  "use no memo";
  const { boot, dataRef, screenRef } = core;
  const { comments, setAsk, setCapture, setComments, setFind, setFocusMode } = dialogs;
  const { toggleDocList } = docListPlace;
  const { t } = env;
  const { tabs, toggleCollapsed } = frames;
  const { openLastJournalToday } = journalOpeners;
  const { go } = navigation;
  const { setCreate } = newPageDraft;
  const { openSplitSearch, splitShown, startPresentation } = pageView;
  const { openSearch, palette, searchOpen } = paletteHandle;
  const { officeFile, officeShown } = places;
  const { commentsShownRef, featureShown, placeShown, toggleTheme, uiAi } = prefs;
  const { setShortcuts, toggleReadingRef } = shortcutState;
  const { askRef, openAsk, showCommentsPanel } = sidePanels;
  const { titledPages } = view;
  const runShortcut = (action: ShortcutAction) => {
    switch (action) {
      case "search":
        // Open: closes and keeps what was typed for the next time.
        if (searchOpen()) palette.current?.hide();
        else openSearch({ split: false });
        break;
      case "find":
        setFind((f) => ({ open: true, key: f.key + 1 }));
        break;
      case "newPage":
        setCreate(true);
        break;
      case "capture":
        openQuickCapture(setCapture);
        break;
      case "shortcuts":
        setShortcuts(true);
        break;
      case "readMode":
        toggleReadingRef.current();
        break;
      case "sidebar":
        toggleCollapsed();
        break;
      case "docList":
        toggleDocList();
        break;
      case "focusMode":
        if (screenRef.current === "page" && dataRef.current) setFocusMode((v) => !v);
        break;
      case "comments":
        if (screenRef.current !== "page" || !dataRef.current || !commentsShownRef.current) break;
        if (comments) setComments(false);
        else showCommentsPanel();
        break;
      case "ask":
        // Closed: opens. Open: focus moves into it, or – from inside – it closes.
        if (!aiUsable(uiAi, "ask")) break;
        if (askRef.current && document.querySelector(".ask-panel")?.contains(document.activeElement)) setAsk(null);
        else openAsk("");
        break;
      case "theme":
        toggleTheme();
        break;
      case "splitView":
        if (splitShown) tabs.closeFrame(1);
        else openSplitSearch();
        break;
      case "present":
        startPresentation();
        break;
      case "journalToday":
        if (featureShown("journal") && placeShown("journal")) openLastJournalToday();
        break;
      case "foldAll":
      case "unfoldAll":
        foldAllSections(action === "foldAll");
        break;
      case "back":
        goBack();
        break;
      case "forward":
        goForward();
        break;
      case "study":
        if (featureShown("flashcards") && placeShown("study")) go("study");
        break;
      // G, then T / H / I (#967).
      case "goTasks":
        if (placeShown("tasks")) go("tasks");
        break;
      case "goHome":
        go("home");
        break;
      case "goInbox":
        go("inbox");
        break;
    }
  };
  // "Drucken / PDF" of the open page: the options dialog, then the copy.
  const printOpenPageNow = () => requestPrint({ kind: "page", run: (options) => printPage(undefined, options) });
  // How a place of the back and forward lists reads (modules/app-shell/ui/history-
  // buttons.tsx): pages with their icon and current title, records with
  // their title (remembered while they were open) and their database,
  // screens and sections of the settings with their name.
  const describeStep = (hash: string): StepLook => {
    const kept = rememberedTitle(hash);
    const screenLook = (title: string, Icon: typeof House): StepLook => ({ title, icon: <Icon size={16} /> });
    if (hash.startsWith("page=")) {
      const target = parsePageLocation(hash);
      const page = target ? titledPages.find((p) => p.id === target.pageId) : undefined;
      const pageTitle = page ? page.title || t("Ohne Titel", "Untitled") : "";
      if (target?.rowId) {
        const open = document.querySelector<HTMLTextAreaElement>(":is(.modal.record-dialog, .record-page) .row-title-input");
        const now = parsePageLocation(location.hash);
        const title = (now?.rowId === target.rowId && open?.value.trim()) || "";
        return {
          title: title || kept?.title || t("Eintrag", "Record||database noun"),
          detail: pageTitle || undefined,
          icon: <PageIcon name={page ? shownPageIcon(page.icon, page.kind) : kept?.icon || ""} size={16} />,
          remember: title ? { title, icon: page?.icon } : undefined,
        };
      }
      const title = pageTitle || kept?.title || t("Seite", "Page");
      return { title, icon: <PageIcon name={page ? shownPageIcon(page.icon, page.kind) : kept?.icon || ""} size={16} />, remember: page ? { title, icon: page.icon } : undefined };
    }
    const settings = parseSettingsHash(hash);
    if (settings) {
      const area = settings.area === "admin" ? t("Einstellungen: Instanz", "Settings: instance") : t("Einstellungen", "Settings");
      const section = findSection(settings.area, settings.section);
      return {
        title: section
          ? t(section.title.de, section.title.en)
          : isSettingsOverview(hash)
            ? t("Übersicht", "Overview")
            : settings.area === "admin"
              ? t("Instanz", "Instance")
              : t("Einstellungen", "Settings"),
        detail: section ? area : isSettingsOverview(hash) || settings.area === "admin" ? t("Einstellungen", "Settings") : undefined,
        icon: <GearSix size={16} />,
      };
    }
    const [base, id] = hash.split("/");
    if (hash === LIBRARY_HOME) return screenLook(t("Bibliothek", "Library"), Books);
    const library = parseLibraryHash(hash);
    if (library) {
      const space = boot.spaces.find((sp) => sp.id === library.spaceId);
      const book = library.bookId ? titledPages.find((p) => p.id === (library.chapterId || library.bookId)) : undefined;
      const name = book ? book.title || t("Ohne Titel", "Untitled") : space?.name;
      return { title: name || kept?.title || t("Bibliothek", "Library"), detail: book ? space?.name : undefined, icon: <Books size={16} />, remember: name ? { title: name } : undefined };
    }
    if (base === "space" && id) {
      const sub = boot.spaces.find((sp) => sp.id === id);
      const name = sub?.name;
      return { title: name || kept?.title || t("Unterbereich", "Sub-space"), icon: sub ? <SubspaceIcon space={sub} size={16} /> : <FolderSimple size={16} />, remember: name ? { title: name } : undefined };
    }
    if (base === "collection") {
      const name = boot.collections?.find((c) => c.id === id)?.name;
      return { title: name || kept?.title || t("Sammlung", "Collection"), icon: <FolderSimple size={16} />, remember: name ? { title: name } : undefined };
    }
    if (base === "tags" && id) return { title: kept?.title || t("Tag", "Tag"), detail: t("Tags", "Tags"), icon: <TagIcon size={16} /> };
    if (base === "meetings" || base === "meeting")
      return { title: kept?.title || t("Meetings", "Meetings"), detail: id ? t("Meetings", "Meetings") : undefined, icon: <CalendarCheck size={16} /> };
    if (base === "office") {
      const name = id === officeFile ? officeShown?.name : undefined;
      return { title: name || kept?.title || t("Office-Datei", "Office file"), icon: <FileText size={16} />, remember: name ? { title: name } : undefined };
    }
    if (base === "mail") return { title: kept?.title || t("Mail", "Mail"), icon: <EnvelopeSimple size={16} /> };
    if (base === "chat") {
      const conversation = id ? knownChat(id) : undefined;
      const name = conversation ? conversationTitle(conversation, boot.user.id, { general: t("Allgemein", "General"), self: t("Nur du", "Just you") }) : "";
      return { title: name || kept?.title || t("Chat", "Chat"), detail: id ? t("Chat", "Chat") : undefined, icon: <ChatsCircle size={16} />, remember: name ? { title: name } : undefined };
    }
    switch (base) {
      case "inbox":
        return screenLook(t("Posteingang", "Inbox"), Bell);
      case "tasks":
        return screenLook(t("Meine Aufgaben", "My tasks"), CheckSquare);
      case "tags":
        return screenLook(t("Tags", "Tags"), TagIcon);
      case "graph":
        return screenLook(t("Graph", "Graph"), Graph);
      case "media":
        return screenLook(t("Medien", "Media"), ImageSquare);
      case "study":
        return screenLook(t("Lernen", "Study"), Cards);
      case "calendars":
        return screenLook(t("Alle Kalender", "All calendars"), CalendarDots);
      case "trash":
        return screenLook(t("Papierkorb", "Trash"), Trash);
      default:
        return screenLook(t("Startseite", "Home"), House);
    }
  };
  const describeTab = (place: string): PlaceLook => {
    const look = describeStep(place);
    return { title: look.title, icon: look.icon };
  };
  return { runShortcut, printOpenPageNow, describeStep, describeTab };
}
export type Shortcuts = ReturnType<typeof useShortcuts>;
