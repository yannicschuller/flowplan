import type { Dispatch, RefObject, SetStateAction } from "react";
import type { Screen } from "./screen";
import type { PageData } from "./page-data";
import { useT } from "@/modules/i18n/ui/i18n";
import type { PageKind, Page, Bootstrap } from "@/modules/shared/types";
import type { OnboardingStep } from "@/modules/onboarding/ui/onboarding";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { PlanMeeting } from "@/modules/scheduling/ui/schedule-button";
import { type FeatureModule, PAGE_KIND_MODULE } from "@/modules/instance/feature-modules";
import type { AiCardsStart } from "@/modules/ui/ui/flashcards-ai";
import { feedbackEntries, openFeedbackEntry } from "./help-menu";
import { useFrameTabs } from "./frame-tabs";
import type { WorkspacePlace } from "@/modules/workspaces/workspace-navigation";
import { useCenterPage } from "./use-center-page";
import { type PageLocation, pageLocationHash } from "@/modules/ui/page-location";
import type { PaletteDeck, CommandAction, CommandPaletteProps } from "./command-palette";
import {
  FileText,
  Tray,
  Table,
  PresentationChart,
  Screencast,
  Notebook,
  CalendarCheck,
  NotePencil,
  FlowArrow,
  FolderSimple,
  FunnelSimple,
  Gauge,
  MagnifyingGlass,
  Compass,
  CheckSquare,
  SquaresFour,
  UploadSimple,
  House,
  SlidersHorizontal,
  Bell,
  ChatsCircle,
  Tag as TagIcon,
  Books,
  ImageSquare,
  Cards,
  Graph,
  Trash,
  GearSix,
  Plus,
  Keyboard,
  Info as InfoIcon,
  Megaphone,
  EnvelopeSimple,
  ShieldCheck,
  Sun,
  Moon,
  SidebarSimple,
  ListDashes,
  SquareSplitHorizontal,
  TextAa,
  PencilSimple,
  BookOpen,
  Star,
  CalendarDot,
  ChatCircle,
  DownloadSimple,
  Printer,
  QrCode,
  Presentation as PresentIcon,
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  MarkdownLogo,
  ClockCounterClockwise,
  ShareNetwork,
  Sparkle,
} from "@phosphor-icons/react";
import { runWorkspaceAction } from "./background-tasks";
import { showOnDisplay } from "@/modules/ui/ui/show-on-display";
import { connectCalendar } from "@/modules/calendar/ui/calendar-wizard-event";
import { aiUsable } from "@/modules/ai/client";
import { openWhatsNew } from "@/modules/instance/update-notes-client";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { foldAllSections } from "@/modules/ui/heading-folds";
import { pageClickOpen } from "@/modules/database-model/page-open-pref";
import { pageOpen as pageOpenPref } from "@/modules/database-model/page-open-pref-client";
import { snippetHit, jumpTo, byText } from "@/modules/app-shell/jump";
import { openQuickCapture } from "./open-quick-capture";
import type { Command } from "@/modules/app-shell/optimistic-commands";
export function paletteActions({ screen, data, t, addPage, newCollection, setCapture, journalsByUse, openJournalToday, boot, setFind, setOnboardingStep, setOnboarding, mutate, openTemplates, setImportWizard, go, setCustomizeHome, chatShown, mailShown, meetingsShown, setPlanning, hasLibrary, openLibraryHome, setStudyDeck, uiAi, featureShown, setAiCards, setNewWorkspace, setShortcuts, feedback, toPlace, dark, toggleTheme, toggleCollapsed, docList, toggleDocList, wide, splitShown, tabs, openSplitSearch, setFocusMode, canRead, reading, toggleReading, act, todayJournal, toggleTodayFavorite, commentsShown, showCommentsPanel, setPageExport, printOpenPage, setPageQr, startPresentation, presentDisplays, setSourcePage, setHistory, setShare, canAsk, openAsk, placeShown, commandTab, openSplit, besideRoom, openPageAs, openPage }: {
  screen: Screen;
  data: PageData | null;
  t: ReturnType<typeof useT>;
  addPage: (kind?: PageKind, parentId?: string | null, sid?: string, rowId?: string | null) => void;
  newCollection: () => void;
  setCapture: Dispatch<SetStateAction<boolean>>;
  journalsByUse: () => Page[];
  openJournalToday: (journalId: string) => Promise<void>;
  boot: Bootstrap;
  setFind: Dispatch<SetStateAction<{ open: boolean; key: number }>>;
  setOnboardingStep: Dispatch<SetStateAction<OnboardingStep | undefined>>;
  setOnboarding: Dispatch<SetStateAction<boolean>>;
  mutate: (b: Command, options?: { refresh?: boolean }) => Promise<CommandAnswer>;
  openTemplates: () => void;
  setImportWizard: Dispatch<SetStateAction<boolean>>;
  go: (s: Screen, keepNav?: boolean) => void;
  setCustomizeHome: Dispatch<SetStateAction<number>>;
  chatShown: boolean;
  mailShown: boolean;
  meetingsShown: boolean;
  setPlanning: Dispatch<SetStateAction<PlanMeeting | null>>;
  hasLibrary: boolean;
  openLibraryHome: () => void;
  setStudyDeck: Dispatch<SetStateAction<{ pageId: string; title: string } | null>>;
  uiAi: Bootstrap["ai"] | undefined;
  featureShown: (module: FeatureModule | undefined) => boolean;
  setAiCards: Dispatch<SetStateAction<AiCardsStart | null>>;
  setNewWorkspace: Dispatch<SetStateAction<boolean>>;
  setShortcuts: Dispatch<SetStateAction<boolean>>;
  feedback: () => ReturnType<typeof feedbackEntries>;
  toPlace: (place: string) => boolean;
  dark: boolean;
  toggleTheme: () => void;
  toggleCollapsed: () => void;
  docList: boolean;
  toggleDocList: () => void;
  wide: boolean;
  splitShown: boolean;
  tabs: ReturnType<typeof useFrameTabs>;
  openSplitSearch: () => void;
  setFocusMode: Dispatch<SetStateAction<boolean>>;
  canRead: boolean;
  reading: boolean;
  toggleReading: () => void;
  act: (b: Command, retry?: () => void) => Promise<CommandAnswer | null>;
  todayJournal: Page | undefined;
  toggleTodayFavorite: (journalId: string) => Promise<CommandAnswer | null>;
  commentsShown: boolean;
  showCommentsPanel: () => void;
  setPageExport: Dispatch<SetStateAction<boolean>>;
  printOpenPage: () => void;
  setPageQr: Dispatch<SetStateAction<boolean>>;
  startPresentation: () => void;
  presentDisplays: boolean;
  setSourcePage: Dispatch<SetStateAction<string | null>>;
  setHistory: Dispatch<SetStateAction<boolean>>;
  setShare: Dispatch<SetStateAction<boolean>>;
  canAsk: boolean;
  openAsk: (question: string) => void;
  placeShown: (place: WorkspacePlace | undefined) => boolean;
  commandTab: RefObject<number | null>;
  openSplit: (id: string, from?: number) => void;
  besideRoom: boolean;
  openPageAs: ReturnType<typeof useCenterPage>["openPageAs"];
  openPage: (id: string, target?: PageLocation, keepNav?: boolean) => Promise<void>;
}) {
  const paletteCommands = (query: string, paletteDecks: readonly PaletteDeck[]): CommandAction[] => {
    const openPageData = screen === "page" && data ? data : null;
    const commandActions: CommandAction[] = [
      { label: t("Neue Seite", "New page"), keywords: t("dokument anlegen erstellen notiz", "dokument anlegen erstellen notiz document new create note page"), icon: FileText, run: () => addPage() },
      { label: t("Erfassen", "Capture"), keywords: t("eingang inbox notiz schnell erfassen", "eingang inbox notiz schnell erfassen inbox note quick capture"), icon: Tray, run: () => openQuickCapture(setCapture) },
      { label: t("Neue Datenbank", "New database"), keywords: t("tabelle projekt anlegen", "tabelle projekt anlegen table project create database"), icon: Table, run: () => addPage("database") },
      { label: t("Neues Whiteboard", "New whiteboard"), keywords: "board canvas zeichnen", icon: PresentationChart, run: () => addPage("whiteboard"), module: PAGE_KIND_MODULE.whiteboard },
      { label: t("Neues Journal", "New journal"), keywords: t("tagebuch tag", "tagebuch tag diary day journal"), icon: Notebook, run: () => addPage("journal"), module: PAGE_KIND_MODULE.journal },
      // "Journal: Heute" – with several journals one per journal, the last used first.
      ...journalsByUse().map((journal, _, list) => ({
        label: list.length > 1 ? t(`Journal: Heute – ${journal.title || t("Ohne Titel", "Untitled")}`, `Journal: Today – ${journal.title || t("Ohne Titel", "Untitled")}`) : t("Journal: Heute", "Journal: Today"),
        keywords: `${t("tagebuch tag heute eintrag", "tagebuch tag heute diary day today entry journal")} ${journal.title}`,
        icon: CalendarCheck,
        run: () => runWorkspaceAction(openJournalToday(journal.id)),
        module: "journal" as const,
        place: "journal" as const,
      })),
      { label: t("Neues Notizbuch", "New notebook"), keywords: t("handschrift stift zeichnen heft goodnotes pdf", "handschrift stift zeichnen heft goodnotes pdf handwriting pencil notebook sketch"), icon: NotePencil, run: () => addPage("notebook"), module: PAGE_KIND_MODULE.notebook },
      ...(boot.workspace.guest ? [] : [{ label: t("Neuer Workflow", "New workflow"), keywords: t("automation ablauf regel auslöser", "automation ablauf regel auslöser automation flow rule trigger workflow"), icon: FlowArrow, run: () => addPage("workflow"), module: PAGE_KIND_MODULE.workflow }]),
      { label: t("Neues Dashboard", "New dashboard"), keywords: t("übersicht kennzahlen kacheln", "übersicht kennzahlen kacheln overview metrics tiles dashboard"), icon: Gauge, run: () => addPage("dashboard"), module: PAGE_KIND_MODULE.dashboard },
      { label: t("Neuer Ordner", "New folder"), keywords: t("dateien ablage hochladen", "dateien ablage hochladen files storage upload folder"), icon: FolderSimple, run: () => addPage("folder"), module: PAGE_KIND_MODULE.folder },
      { label: t("Neue Sammlung", "New collection"), keywords: t("sammlungen suche filter speichern", "sammlungen suche filter speichern collections saved search"), icon: FunnelSimple, run: () => newCollection() },
      { label: t("Auf der Seite suchen", "Find on page"), keywords: t("finden text treffer strg f", "finden text treffer strg f find text match ctrl f"), icon: MagnifyingGlass, run: () => setFind((f) => ({ open: true, key: f.key + 1 })) },
      { label: t("Einführung ansehen", "Show introduction"), keywords: t("onboarding tour hilfe willkommen", "onboarding tour hilfe willkommen help welcome"), icon: Compass, run: () => { setOnboardingStep(undefined); setOnboarding(true); } },
      // The checklist after the introduction, hidden earlier (modules/onboarding/getting-started.ts).
      ...(boot.gettingStarted?.hidden
        ? [{ label: t("Erste Schritte anzeigen", "Show getting started"), keywords: t("checkliste einstieg start", "checkliste einstieg start checklist onboarding getting started"), icon: CheckSquare, run: () => runWorkspaceAction(mutate({ action: "gettingStarted.hide", workspaceId: boot.workspace.id, hidden: false })) }]
        : []),
      // Administrators: the introduction's traffic lights for the instance.
      ...(boot.user.isAdmin
        ? [{ label: t("Instanz einrichten", "Set up the instance"), keywords: t("admin status ampel mail sso sicherung backup ki https", "admin status ampel mail sso sicherung backup ki https traffic light setup backup ai"), icon: Compass, run: () => { setOnboardingStep("setup"); setOnboarding(true); } }]
        : []),
      { label: t("Vorlagen öffnen", "Open templates"), keywords: "template galerie", icon: SquaresFour, run: openTemplates },
      ...(boot.workspace.role !== "viewer" && !boot.workspace.guest
        ? [
            {
              label: t("Importieren …", "Import …"),
              keywords: t(
                "import notion obsidian markdown csv excel word confluence evernote trello jira anki bookstack zip datei hochladen",
                "import notion obsidian markdown csv excel word confluence evernote trello jira anki bookstack zip datei hochladen file upload",
              ),
              icon: UploadSimple,
              run: () => setImportWizard(true),
            },
          ]
        : []),
      { label: t("Zur Startseite", "Go to home"), keywords: "home start", icon: House, run: () => go("home") },
      {
        label: t("Startseite anpassen", "Customise home page"),
        keywords: t("widgets anordnen personalisieren dashboard", "widgets anordnen personalisieren dashboard arrange personalise personalize customise customize home"),
        icon: SlidersHorizontal,
        run: () => {
          go("home");
          setCustomizeHome((n) => n + 1);
        },
      },
      { label: t("Posteingang öffnen", "Open inbox"), keywords: "inbox benachrichtigungen", icon: Bell, run: () => go("inbox") },
      ...(chatShown ? [{ label: t("Chat öffnen", "Open chat"), keywords: "chat kanal channel nachricht message", icon: ChatsCircle, module: "chat" as const, run: () => go("chat") }] : []),
      ...(mailShown ? [{ label: t("Mail öffnen", "Open mail"), keywords: "mail e-mail email posteingang inbox imap", icon: EnvelopeSimple, run: () => go("mail") }] : []),
      ...(meetingsShown
        ? [
            { label: t("Meetings öffnen", "Open meetings"), keywords: t("meetings termine besprechung kalender", "meetings termine appointments calendar"), icon: CalendarCheck, module: "scheduling" as const, run: () => go("meetings") },
            { label: t("Meeting planen", "Plan a meeting"), keywords: t("meeting einladen termin", "meeting invite schedule"), icon: CalendarCheck, module: "scheduling" as const, run: () => setPlanning({}) },
          ]
        : []),
      ...(!boot.user.demo
        ? [
            {
              label: t("Kalender verbinden", "Connect a calendar"),
              keywords: t("kalender ical ics caldav google outlook abonnieren synchronisieren", "kalender calendar ical ics caldav google outlook subscribe sync"),
              icon: CalendarCheck,
              module: "calendar" as const,
              run: () => connectCalendar(),
            },
          ]
        : []),
      { label: t("Meine Aufgaben", "My tasks"), keywords: t("tasks todo fällig", "tasks todo fällig due aufgaben"), icon: CheckSquare, run: () => go("tasks"), place: "tasks" },
      { label: t("Tags", "Tags"), keywords: t("tags schlagwörter eigenschaften", "tags labels properties schlagwörter"), icon: TagIcon, run: () => go("tags") },
      ...(hasLibrary ? [{ label: t("Bibliothek öffnen", "Open library"), keywords: t("bibliothek regale bücher wissen", "bibliothek regale bücher library shelves books knowledge"), icon: Books, run: openLibraryHome }] : []),
      { label: t("Medien", "Media"), keywords: t("bilder dateien", "bilder dateien images files media"), icon: ImageSquare, run: () => go("media") },
      { label: t("Lernen: fällige Karten", "Study: due cards"), keywords: t("lernkarten karteikarten wiederholen stapel vokabeln", "lernkarten karteikarten flashcards cards review decks spaced repetition study"), icon: Cards, run: () => go("study"), module: "flashcards", place: "study" },
      // Each deck with something left today (#study's counts, loaded when the
      // palette opens).
      ...paletteDecks.map((d) => ({ label: t(`Lernen: ${d.title || t("Ohne Titel", "Untitled")}`, `Study: ${d.title || t("Ohne Titel", "Untitled")}`), keywords: t(`lernkarten stapel fällig ${d.left}`, `lernkarten stapel flashcards deck due ${d.left}`), icon: Cards, run: () => setStudyDeck({ pageId: d.pageId, title: d.title }), module: "flashcards" as const, place: "study" as const })),
      // From the open page (a deck: into it), else from pasted text or a file.
      ...(aiUsable(uiAi, "flashcards") && !boot.workspace.guest && featureShown("flashcards")
        ? [
            {
              label: t("Lernkarten mit KI erstellen", "Create flashcards with AI"),
              keywords: t("ki karteikarten lernen generieren vorschlagen pdf", "ki karteikarten lernen generieren vorschlagen pdf ai flashcards generate cards quiz"),
              icon: Cards,
              run: () =>
                setAiCards(
                  openPageData && !openPageData.encrypted
                    ? openPageData.page.kind === "database"
                      ? { deckId: openPageData.page.id }
                      : { pageId: openPageData.page.id, pageTitle: openPageData.page.title }
                    : {},
                ),
            },
          ]
        : []),
      { label: t("Graph der Verlinkungen", "Graph of links"), keywords: "graph netz verbindungen links karte", icon: Graph, run: () => go("graph"), place: "graph" },
      { label: t("Papierkorb", "Trash"), keywords: t("trash gelöscht wiederherstellen", "trash gelöscht wiederherstellen papierkorb deleted restore"), icon: Trash, run: () => go("trash") },
      { label: t("Einstellungen", "Settings"), keywords: t("settings konto mitglieder profil sprache", "settings konto mitglieder preferences account members profile language"), icon: GearSix, run: () => go("settings") },
      // The configurator of a new workspace, as in the workspace menu.
      ...(boot.instance?.allowWorkspaceCreation !== false
        ? [{ label: t("Arbeitsbereich erstellen", "Create workspace"), keywords: t("neuer arbeitsbereich anlegen team einrichten", "neuer arbeitsbereich anlegen team einrichten new workspace create team set up"), icon: Plus, run: () => setNewWorkspace(true) }]
        : []),
      { label: t("Tastenkürzel", "Keyboard shortcuts"), keywords: t("shortcuts tasten hilfe tastatur", "shortcuts tasten hilfe keyboard keys help hotkeys"), icon: Keyboard, run: () => setShortcuts(true) },
      // Feedback (#846): report a bug, suggest an idea, ask in Discord – or
      // the instance's own form; none when the instance switched it off.
      ...feedback().map((entry) => ({ label: entry.label, keywords: entry.keywords, icon: entry.icon, run: () => openFeedbackEntry(entry) })),
      { label: t("Über K-Note", "About K-Note"), keywords: t("über info version lizenz quellcode hilfe", "über info about version licence license source code help"), icon: InfoIcon, run: () => { if (!toPlace("settings/about")) location.hash = "settings/about"; } },
      { label: t("Was ist neu", "What’s new"), keywords: t("neu neuigkeiten update version änderungen changelog versionshinweise", "neu neuigkeiten new news update version changes changelog release notes"), icon: Megaphone, run: openWhatsNew },
      // The instance's part of the settings (#532; formerly "Administration").
      ...(boot.user.isAdmin
        ? [{ label: t("Einstellungen: Instanz", "Settings: instance"), keywords: t("admin administration instanz betrieb", "admin administration instanz betrieb instance operations"), icon: ShieldCheck, run: () => { if (!toPlace(settingsHash({ area: "admin" }).slice(1))) location.hash = settingsHash({ area: "admin" }); } }]
        : []),
      { label: dark ? t("Helles Design", "Light theme") : t("Dunkles Design", "Dark theme"), keywords: "theme dark light nacht farbe", icon: dark ? Sun : Moon, run: toggleTheme },
      { label: t("Seitenleiste ein- oder ausblenden", "Show or hide sidebar"), keywords: "sidebar navigation", icon: SidebarSimple, run: toggleCollapsed },
      {
        label: docList ? t("Dokumentliste ausblenden", "Hide the document list") : t("Dokumentliste anzeigen", "Show the document list"),
        keywords: t("dokumentliste seitenliste notizen liste spalte", "dokumentliste seitenliste notizen liste spalte document list page list notes column"),
        icon: ListDashes,
        run: toggleDocList,
      },
      ...(wide
        ? [
            splitShown
              ? { label: t("Geteilte Ansicht schließen", "Close split view"), keywords: t("split nebeneinander zwei seiten", "split nebeneinander zwei seiten side by side two pages"), icon: SquareSplitHorizontal, run: () => tabs.closeFrame(1) }
              : { label: t("Seite daneben öffnen …", "Open a page beside it …"), keywords: t("split geteilte ansicht nebeneinander zwei seiten", "split geteilte ansicht nebeneinander zwei seiten view side by side two pages"), icon: SquareSplitHorizontal, run: () => setTimeout(openSplitSearch) },
          ]
        : []),
      ...(openPageData
        ? [
            { label: t("Fokusmodus", "Focus mode"), keywords: "schreiben ablenkungsfrei zen wortziel", icon: TextAa, run: () => setFocusMode(true) },
            ...(canRead
              ? [
                  reading
                    ? { label: t("Bearbeiten", "Edit"), keywords: "lesemodus bearbeiten schreiben edit read", icon: PencilSimple, run: toggleReading }
                    : { label: t("Lesemodus", "Reading mode"), keywords: "lesemodus lesen nur lesen read view", icon: BookOpen, run: toggleReading },
                ]
              : []),
            {
              label: boot.favorites.includes(openPageData.page.id) ? t("Aus Favoriten entfernen", "Remove from favourites") : t("Zu Favoriten", "Add to favourites"),
              keywords: "favorit stern",
              icon: Star,
              run: () =>
                runWorkspaceAction(act({ action: "favorite", pageId: openPageData.page.id, value: !boot.favorites.includes(openPageData.page.id) })),
            },
            ...(todayJournal
              ? [
                  {
                    label: boot.todayFavorites?.includes(todayJournal.id) ? t("Heute aus Favoriten entfernen", "Remove today from favourites") : t("Heute zu Favoriten", "Add today to favourites"),
                    keywords: t("favorit stern journal tag heute", "favorit stern journal tag heute favourite favorite star journal day today"),
                    icon: CalendarDot,
                    run: () => runWorkspaceAction(toggleTodayFavorite(todayJournal.id)),
                  },
                ]
              : []),
            {
              label: openPageData.following ? t("Seite nicht mehr folgen", "Unfollow page") : t("Seite folgen", "Follow page"),
              keywords: "benachrichtigen glocke follow",
              icon: Bell,
              run: () => runWorkspaceAction(act({ action: "page.follow", pageId: openPageData.page.id, follow: !openPageData.following })),
            },
            ...(commentsShown ? [{ label: t("Kommentare öffnen", "Open comments"), keywords: "comments diskussion", icon: ChatCircle, run: showCommentsPanel }] : []),
            // Not for an end-to-end encrypted page, as in the page menu and Ctrl/⌘+P.
            ...(!openPageData.encrypted
              ? [
                  { label: t("Seite exportieren", "Export page"), keywords: "markdown html zip download export", icon: DownloadSimple, run: () => setPageExport(true) },
                  { label: t("Drucken oder als PDF sichern", "Print or save as PDF"), keywords: "pdf print drucken", icon: Printer, run: () => printOpenPage() },
                ]
              : []),
            { label: t("QR-Code der Seite", "Page QR code"), keywords: "qr code etikett label scan", icon: QrCode, run: () => setPageQr(true) },
            ...(openPageData.page.kind === "document" && !openPageData.locked
              ? [{ label: t("Präsentieren", "Present"), keywords: t("präsentation folien vortrag beamer", "präsentation folien vortrag beamer presentation slides talk slideshow"), icon: PresentIcon, run: startPresentation }]
              : []),
            ...(presentDisplays && ["document", "whiteboard"].includes(openPageData.page.kind) && !openPageData.locked && !openPageData.encrypted
              ? [{ label: t("Auf Bildschirm zeigen", "Show on a display"), keywords: t("präsentation fernseher apple tv display raum", "präsentation fernseher apple tv display raum presentation screen room cast"), icon: Screencast, run: () => showOnDisplay({ pageId: openPageData.page.id, menu: true }) }]
              : []),
            // Folding headings (modules/ui/heading-folds.ts): the page's text, or an open record's.
            ...(["document", "journal", "database"].includes(openPageData.page.kind)
              ? [
                  {
                    label: t("Alle Abschnitte einklappen", "Collapse all sections"),
                    keywords: t("überschriften zuklappen falten gliederung abschnitte", "überschriften zuklappen falten gliederung abschnitte headings fold collapse outline sections"),
                    icon: ArrowsInLineVertical,
                    run: () => foldAllSections(true),
                  },
                  {
                    label: t("Alle Abschnitte ausklappen", "Expand all sections"),
                    keywords: t("überschriften aufklappen entfalten gliederung abschnitte", "überschriften aufklappen entfalten gliederung abschnitte headings unfold expand outline sections"),
                    icon: ArrowsOutLineVertical,
                    run: () => foldAllSections(false),
                  },
                ]
              : []),
            ...(openPageData.page.kind === "document"
              ? [
                  {
                    label: t("Als Markdown bearbeiten", "Edit as Markdown"),
                    keywords: "markdown quelltext source text md",
                    icon: MarkdownLogo,
                    run: () => setSourcePage(openPageData.page.id),
                  },
                ]
              : []),
            { label: t("Versionsverlauf", "Version history"), keywords: "history versionen wiederherstellen", icon: ClockCounterClockwise, run: () => setHistory(true) },
            { label: t("Teilen", "Share"), keywords: "share link freigeben", icon: ShareNetwork, run: () => setShare(true) },
          ]
        : []),
    ];
    if (canAsk)
      commandActions.unshift({
        label: t("KI fragen …", "Ask AI …"),
        keywords: t("ki fragen frage antwort assistent chat", "ki fragen frage antwort assistent chat ai ask question answer assistant"),
        icon: Sparkle,
        // The text typed so far becomes the question.
        run: () => openAsk(query.replace(/^>\s*/, "").replace(/^(ki fragen|ask ai)\s*…?\s*/i, "").trim()),
      });
    return commandActions.filter((a) => featureShown(a.module) && placeShown(a.place));
  };
  // A command chosen in the palette (closed by then).
  const runPaletteCommand = (action: CommandAction, intoTab: number | null) => {
    // After the "+" of the tab bar (#444): a command that leads to a screen
    // (My tasks, Inbox, Settings …) opens it in a new tab of that frame;
    // dialogs and other commands run as usual.
    commandTab.current = intoTab !== null && tabs.on ? intoTab : null;
    try {
      action.run();
    } finally {
      commandTab.current = null;
    }
  };
  // A hit or recently viewed page chosen in the palette (closed by then).
  const openPaletteHit: CommandPaletteProps["onOpen"] = (item, mode, { split: intoSplit, tab: intoTab }) => {
    // Chosen for the split view: the page opens next to the open one.
    if (intoSplit) return openSplit(item.result.id);
    const p = item.result;
    // A page chosen plainly: as the person's "Seiten öffnen" says (#859);
    // records, comments and files open where they are, as before.
    if (intoTab === null && mode === "here" && !p.rowId && p.kind !== "comment" && p.kind !== "file") {
      const how = pageClickOpen(pageOpenPref(), null, { beside: besideRoom });
      if (how && how !== "full") return openPageAs(p.id, how);
    }
    // Chosen for a new tab (#444): there, in the frame it was asked for.
    if (intoTab !== null && tabs.on && tabs.openPlace(pageLocationHash({ pageId: p.id, rowId: p.rowId }).slice(1), "tab", intoTab)) return;
    // ⌘/Ctrl+Enter or -click: a new tab (with Shift the other frame); a
    // page chosen while the right frame is worked in opens there (#279).
    if (tabs.on && (mode !== "here" || !p.rowId) && tabs.openPlace(pageLocationHash({ pageId: p.id, rowId: p.rowId }).slice(1), mode)) return;
    if (item.kind === "recent") return runWorkspaceAction(openPage(p.id, p.rowId ? { pageId: p.id, rowId: p.rowId } : undefined));
    // The block with the hit flashes once the page is open.
    const hit = item.result.kind === "comment" || item.result.kind === "file" ? "" : snippetHit(item.result.snippet);
    if (hit) jumpTo({ pageId: p.id, rowId: p.rowId }, byText(hit));
    runWorkspaceAction(openPage(p.id, p.rowId ? { pageId: p.id, rowId: p.rowId } : undefined));
  };
  return { paletteCommands, runPaletteCommand, openPaletteHit };
}
