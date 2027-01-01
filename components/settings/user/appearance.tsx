"use client";
// Settings → Darstellung & Sprache: language (profile, all devices), "Uhrzeit"
// (#986, lib/clock.ts: automatic, 24 or 12 hours; profile, all devices),
// light or dark (this device), the workspace's look, Flowplan's own (#196) or
// the person's own accent and background (#796; profile, all devices), the page icon above or next to the title (#214,
// profile, all devices), the arrow after links to the web (#217, profile,
// all devices), the related pages, backlinks and unlinked mentions below
// pages and records (#1015, profile, all devices, else the workspace's
// default), the sub-page list below pages and records (#1283, profile, all
// devices), where the page's comments go (#1282, profile, all devices), what "> " creates in the editor (#230,
// profile, all devices), the formatting toolbar's buttons, order and
// groups (#292, profile, all devices), the editor's block handles and code blocks
// and draw.io's theme
// and interface (this device),
// "Schriftart" (#512, profile, all devices), "Textgröße" (#857, profile, all devices), "Animationen" (#260, profile, all devices), in the app for iPhone and
// iPad what the swipe from the left edge does (#285, this device), pages at full width (#257,
// profile, all devices),
// keyboard shortcuts, the introduction and "Neuigkeiten nach Updates" with
// "Was ist neu" (#223, profile, all devices), "Aufgaben verschieben" – the
// postpone options of My tasks (#1031, components/settings/user/
// postpone-settings.tsx, profile, all devices), "Beim Öffnen auf dem Handy"
// (lib/start-screen.ts, profile, all devices). "Funktionen" (#378) has its
// own section since 0.13.0 (#836, components/settings/user/feature-modules.tsx).
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { singleKeysOn } from "@/lib/keymap";
import { useInFlowplanApp } from "@/lib/native-app";
import { CircleHalf, Keyboard, Megaphone, Moon, Sun } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { loadView } from "../../load-view";
import { LANGUAGES, LOCALES, isLocale } from "@/lib/i18n";
import { clearLocale, setLocale, useT } from "../../i18n";
import { Select } from "../../select";
import { SECTION_TABS } from "@/lib/settings-tabs";
import { SettingsTabs } from "../settings-tabs";
import { CONTROL, SaveState, SettingGroup, SettingRow, Switch, SwitchRow, useSaveState } from "../../settings-ui";
import { setLineNumbersByDefault, useLineNumbersByDefault } from "@/lib/code-block-prefs";
import { setBlockHandlesAlways, useBlockHandlesAlways } from "@/lib/block-handle-prefs";
import { DiscoveryListSettings } from "./discovery-lists";
import { saveOwnDiscoveryPanels, setOwnDiscoveryPanel, useDiscoveryPanelsState } from "@/lib/discovery-panels-prefs";
import { setEdgeSwipePref, useEdgeSwipeChoosable, useEdgeSwipePref, useForwardSwipeHere } from "@/lib/edge-swipe-pref";
import { useUserSettings } from "../user-context";
import { setDrawioPref, useDrawioPrefs } from "@/lib/drawio-prefs";
import { DRAWIO_UIS, type DrawioUi } from "@/lib/drawio";
import type { TextMenuPref } from "@/lib/text-menu-pref";
import { setTextMenuPrefLocal, textMenuPref, useTextMenuPref } from "@/lib/text-menu-pref-client";
import type { PageIconPref } from "@/lib/page-icon-pref";
import { pageIconPref, setPageIconPrefLocal, usePageIconPref } from "@/lib/page-icon-pref-client";
import { externalLinkIcon, setExternalLinkIconLocal, useExternalLinkIcon } from "@/lib/external-link-icon-pref-client";
import { setVocabularyMarksLocal, useVocabularyMarks } from "../../vocabulary-store";
import type { QuoteShortcutPref } from "@/lib/quote-shortcut-pref";
import { quoteShortcut, setQuoteShortcutLocal, useQuoteShortcut } from "@/lib/quote-shortcut-pref-client";
import { embedConsentState, setEmbedConsent, useEmbedConsent } from "@/lib/embed-consent";
import { nextcloudConsentState, setNextcloudConsent, useNextcloudConsent } from "@/lib/nextcloud-consent";
import type { FormattingToolbarPref } from "@/lib/toolbar-pref";
import { formattingToolbar, setFormattingToolbarLocal, useFormattingToolbar } from "@/lib/toolbar-pref-client";
import { ToolbarLayoutEditor } from "./toolbar-layout-editor";
import type { ToolbarLayoutAnswer } from "@/lib/toolbar-layout-client";
import { AppearancePreview } from "../previews";
import { SidebarToolsSettings } from "./sidebar-tools-settings";
import { PostponeSettings } from "./postpone-settings";
import type { MotionPref } from "@/lib/motion-pref";
import { motionPref, setMotionPrefLocal, useMotionPref } from "@/lib/motion-pref-client";
import type { Corners } from "@/lib/corners-pref";
import { cornersPref, setCornersLocal, useCorners } from "@/lib/corners-pref-client";
import type { TextSize } from "@/lib/text-size-pref";
import { setTextSizeLocal, textSizePref, useTextSize } from "@/lib/text-size-pref-client";
import { fullWidthPages, setFullWidthPagesLocal, useFullWidthPages } from "@/lib/page-width-pref-client";
import { commentMargin, setCommentMarginLocal, useCommentMargin } from "@/lib/comment-margin-pref-client";
import type { PageCommentsPlace, SubpageListPref } from "@/lib/page-layout-prefs";
import { pageCommentsPlace, setPageCommentsLocal, setSubpageListLocal, subpageListPref, usePageCommentsPlace, useSubpageList } from "@/lib/page-layout-prefs-client";
import { setStrikeDoneTasksLocal, strikeDoneTasks, useStrikeDoneTasks } from "@/lib/done-strike-pref-client";
import type { WhiteboardCanvasPref } from "@/lib/whiteboard-canvas-pref";
import { setWhiteboardCanvasLocal, useWhiteboardCanvas, whiteboardCanvas } from "@/lib/whiteboard-canvas-pref-client";
import type { PageOpenPref } from "@/lib/page-open-pref";
import { pageOpen as pageOpenNow, setPageOpenLocal, usePageOpen } from "@/lib/page-open-pref-client";
import type { PageMode } from "@/lib/page-mode";
import { pageModeDefaults, setPageModeLocal, usePageModeDefaults } from "@/lib/page-mode-client";
import type { UpdateNotesLevel } from "@/lib/update-notes-pref";
import type { StartScreen } from "@/lib/start-screen";
import { setStartScreenLocal, startScreen as startScreenNow, useStartScreen } from "@/lib/start-screen-client";
import { openWhatsNew, setUpdateNotesLevelLocal, updateNotesLevel, useUpdateNotesLevel } from "@/lib/update-notes-client";
import { PERSONAL_FONTS, personalFontOf } from "@/lib/personal-font";
import { DEFAULT_FONTS, SYSTEM_FONT, bundledFont, bundledFontFaces, customFontId, fontStack } from "@/lib/theme-fonts";
import type { Bootstrap } from "@/lib/types";
import type { LookChoice, PersonalLook } from "@/lib/workspace-theme";
import { pendingPatch, type PendingPatch } from "@/lib/pending-patch";
import { AccentPicker, BackgroundPicker, SWATCHES } from "./look-pickers";
import dynamic from "next/dynamic";

// Themes (docs/specs/themes.md): loaded when its tab opens.
const ThemesSection = dynamic(() => loadView(() => import("./themes")), { ssr: false });
import { clockPref, formatTimeOfDay, setClockPrefLocal } from "@/lib/clock";
import { setWeekNumbersLocal, useWeekNumbers, weekNumbers } from "@/lib/week-numbers-pref-client";
import { useClockPref, useClockVersion } from "@/lib/use-clock";
import type { ClockPref } from "@/lib/clock-pref";
import { LOCALE_TAG } from "@/lib/locale-tag";

export default function AppearanceSection() {
  const t = useT();
  const keyHints = useKeyboardHints();
  // Inside the apps "automatic" follows the device, not a browser.
  const inApp = useInFlowplanApp();
  const { boot, mutate, theme, setTheme } = useUserSettings();
  const [status, run] = useSaveState();
  const [lookStatus, runLook] = useSaveState();
  const [fontStatus, runFont] = useSaveState();
  const lineNumbers = useLineNumbersByDefault();
  const handlesAlways = useBlockHandlesAlways();
  // The panels below pages and records (#1015): per account, else the
  // workspace's default.
  const discovery = useDiscoveryPanelsState();
  const [discoveryStatus, runDiscovery] = useSaveState();
  const edgeSwipe = useEdgeSwipePref();
  const edgeSwipeChoosable = useEdgeSwipeChoosable();
  const forwardSwipe = useForwardSwipeHere();
  const drawio = useDrawioPrefs();
  const textMenu = useTextMenuPref();
  const [textMenuStatus, runTextMenu] = useSaveState();
  const chooseTextMenu = (value: TextMenuPref) => {
    const before = textMenuPref();
    setTextMenuPrefLocal(value);
    void runTextMenu(async () => {
      try {
        await mutate({ action: "profile.textMenu", textMenu: value });
      } catch (e) {
        setTextMenuPrefLocal(before);
        throw e;
      }
    });
  };
  const pageIcon = usePageIconPref();
  const [pageIconStatus, runPageIcon] = useSaveState();
  const choosePageIcon = (value: PageIconPref) => {
    const before = pageIconPref();
    setPageIconPrefLocal(value);
    void runPageIcon(async () => {
      try {
        await mutate({ action: "profile.pageIcon", pageIcon: value });
      } catch (e) {
        setPageIconPrefLocal(before);
        throw e;
      }
    });
  };
  const linkIcon = useExternalLinkIcon();
  const [linkIconStatus, runLinkIcon] = useSaveState();
  const chooseLinkIcon = (on: boolean) => {
    const before = externalLinkIcon();
    setExternalLinkIconLocal(on);
    void runLinkIcon(async () => {
      try {
        await mutate({ action: "profile.externalLinkIcon", externalLinkIcon: on });
      } catch (e) {
        setExternalLinkIconLocal(before);
        throw e;
      }
    });
  };
  // "Vokabular markieren" (#1799, lib/vocabulary.ts).
  const vocabularyMarks = useVocabularyMarks();
  const [vocabularyStatus, runVocabulary] = useSaveState();
  const chooseVocabulary = (on: boolean) => {
    setVocabularyMarksLocal(on);
    void runVocabulary(async () => {
      try {
        await mutate({ action: "profile.vocabularyMarks", vocabularyMarks: on });
      } catch (e) {
        setVocabularyMarksLocal(!on);
        throw e;
      }
    });
  };
  // "Google-Einbettungen immer laden" (#1095, lib/google-embeds-pref.ts).
  const embedConsent = useEmbedConsent();
  const [googleStatus, runGoogle] = useSaveState();
  const chooseGoogle = (on: boolean) => {
    const before = embedConsentState().always;
    setEmbedConsent({ always: on });
    void runGoogle(async () => {
      try {
        await mutate({ action: "profile.googleEmbedsAuto", googleEmbedsAuto: on });
      } catch (e) {
        setEmbedConsent({ always: before });
        throw e;
      }
    });
  };
  // "Nextcloud-Einbettungen immer laden" (#1274, lib/nextcloud-embeds-pref.ts).
  const nextcloudConsent = useNextcloudConsent();
  const [nextcloudStatus, runNextcloud] = useSaveState();
  const chooseNextcloud = (on: boolean) => {
    const before = nextcloudConsentState().always;
    setNextcloudConsent({ always: on });
    void runNextcloud(async () => {
      try {
        await mutate({ action: "profile.nextcloudEmbedsAuto", nextcloudEmbedsAuto: on });
      } catch (e) {
        setNextcloudConsent({ always: before });
        throw e;
      }
    });
  };
  const quoteMarker = useQuoteShortcut();
  const [quoteStatus, runQuote] = useSaveState();
  const chooseQuoteMarker = (value: QuoteShortcutPref) => {
    const before = quoteShortcut();
    setQuoteShortcutLocal(value);
    void runQuote(async () => {
      try {
        await mutate({ action: "profile.quoteShortcut", quoteShortcut: value });
      } catch (e) {
        setQuoteShortcutLocal(before);
        throw e;
      }
    });
  };
  const toolbar = useFormattingToolbar();
  const [toolbarStatus, runToolbar] = useSaveState();
  const chooseToolbar = (value: FormattingToolbarPref) => {
    const before = formattingToolbar();
    setFormattingToolbarLocal(value);
    void runToolbar(async () => {
      try {
        await mutate({ action: "profile.formattingToolbar", formattingToolbar: value });
      } catch (e) {
        setFormattingToolbarLocal(before);
        throw e;
      }
    });
  };
  const motion = useMotionPref(boot.motion);
  const [motionStatus, runMotion] = useSaveState();
  const chooseMotion = (value: MotionPref) => {
    const before = motionPref();
    setMotionPrefLocal(value);
    void runMotion(async () => {
      try {
        await mutate({ action: "profile.motion", motion: value });
      } catch (e) {
        setMotionPrefLocal(before);
        throw e;
      }
    });
  };
  // "Ecken" (#1374, lib/corners-pref.ts): applies at once, back on failure.
  const corners = useCorners(boot.corners);
  const [cornersStatus, runCorners] = useSaveState();
  const chooseCorners = (value: Corners) => {
    const before = cornersPref();
    setCornersLocal(value);
    void runCorners(async () => {
      try {
        await mutate({ action: "profile.corners", corners: value });
      } catch (e) {
        setCornersLocal(before);
        throw e;
      }
    });
  };
  // "Textgröße" (#857, lib/text-size-pref.ts): applies at once, back on failure.
  const textSize = useTextSize(boot.textSize);
  const [textSizeStatus, runTextSize] = useSaveState();
  const chooseTextSize = (value: TextSize) => {
    const before = textSizePref();
    setTextSizeLocal(value);
    void runTextSize(async () => {
      try {
        await mutate({ action: "profile.textSize", textSize: value });
      } catch (e) {
        setTextSizeLocal(before);
        throw e;
      }
    });
  };
  const allWide = useFullWidthPages(!!boot.fullWidthPages);
  const [wideStatus, runWide] = useSaveState();
  const chooseWide = (on: boolean) => {
    const before = fullWidthPages();
    setFullWidthPagesLocal(on);
    void runWide(async () => {
      try {
        await mutate({ action: "profile.fullWidthPages", fullWidthPages: on });
      } catch (e) {
        setFullWidthPagesLocal(before);
        throw e;
      }
    });
  };
  const margin = useCommentMargin();
  const [marginStatus, runMargin] = useSaveState();
  const chooseMargin = (on: boolean) => {
    const before = commentMargin();
    setCommentMarginLocal(on);
    void runMargin(async () => {
      try {
        await mutate({ action: "profile.commentMargin", commentMargin: on });
      } catch (e) {
        setCommentMarginLocal(before);
        throw e;
      }
    });
  };
  // "Seitenkommentare" (#1282) and "Unterseiten-Liste" (#1283, lib/page-layout-prefs.ts).
  const commentsPlace = usePageCommentsPlace();
  const [commentsPlaceStatus, runCommentsPlace] = useSaveState();
  const chooseCommentsPlace = (value: PageCommentsPlace) => {
    const before = pageCommentsPlace();
    setPageCommentsLocal(value);
    void runCommentsPlace(async () => {
      try {
        await mutate({ action: "profile.pageComments", pageComments: value });
      } catch (e) {
        setPageCommentsLocal(before);
        throw e;
      }
    });
  };
  const subpageList = useSubpageList();
  const [subpageListStatus, runSubpageList] = useSaveState();
  const chooseSubpageList = (value: SubpageListPref) => {
    const before = subpageListPref();
    setSubpageListLocal(value);
    void runSubpageList(async () => {
      try {
        await mutate({ action: "profile.subpageList", subpageList: value });
      } catch (e) {
        setSubpageListLocal(before);
        throw e;
      }
    });
  };
  const strikeDone = useStrikeDoneTasks();
  const [strikeStatus, runStrike] = useSaveState();
  const chooseStrike = (on: boolean) => {
    const before = strikeDoneTasks();
    setStrikeDoneTasksLocal(on);
    void runStrike(async () => {
      try {
        await mutate({ action: "profile.strikeDoneTasks", strikeDoneTasks: on });
      } catch (e) {
        setStrikeDoneTasksLocal(before);
        throw e;
      }
    });
  };
  // "Uhrzeit" (#986, lib/clock.ts), with an example in the clock it gives.
  const clock = useClockPref();
  useClockVersion();
  const [clockStatus, runClock] = useSaveState();
  const chooseClock = (value: ClockPref) => {
    const before = clockPref();
    setClockPrefLocal(value);
    void runClock(async () => {
      try {
        await mutate({ action: "profile.clock", clock: value });
      } catch (e) {
        setClockPrefLocal(before);
        throw e;
      }
    });
  };
  const clockExample = formatTimeOfDay(new Date(2026, 0, 1, 21, 5), LOCALE_TAG);
  // "Kalenderwochen" in the small calendars (#1904, lib/week-numbers-pref.ts).
  const weeks = useWeekNumbers();
  const [weeksStatus, runWeeks] = useSaveState();
  const chooseWeeks = (on: boolean) => {
    const before = weekNumbers();
    setWeekNumbersLocal(on);
    void runWeeks(async () => {
      try {
        await mutate({ action: "profile.weekNumbers", weekNumbers: on });
      } catch (e) {
        setWeekNumbersLocal(before);
        throw e;
      }
    });
  };
  const canvas = useWhiteboardCanvas();
  const [canvasStatus, runCanvas] = useSaveState();
  const chooseCanvas = (value: WhiteboardCanvasPref) => {
    const before = whiteboardCanvas();
    setWhiteboardCanvasLocal(value);
    void runCanvas(async () => {
      try {
        await mutate({ action: "profile.whiteboardCanvas", whiteboardCanvas: value });
      } catch (e) {
        setWhiteboardCanvasLocal(before);
        throw e;
      }
    });
  };
  // "Seiten öffnen" (#859, lib/page-open-pref.ts).
  const opening = usePageOpen();
  const [openingStatus, runOpening] = useSaveState();
  const chooseOpening = (value: PageOpenPref) => {
    const before = pageOpenNow();
    setPageOpenLocal(value);
    void runOpening(async () => {
      try {
        await mutate({ action: "profile.pageOpen", pageOpen: value });
      } catch (e) {
        setPageOpenLocal(before);
        throw e;
      }
    });
  };
  // "Seiten öffnen zum" (#938, lib/page-mode.ts).
  const mode = usePageModeDefaults().personal;
  const [modeStatus, runMode] = useSaveState();
  const chooseMode = (value: PageMode) => {
    const before = pageModeDefaults().personal;
    setPageModeLocal(value);
    void runMode(async () => {
      try {
        await mutate({ action: "profile.pageMode", pageMode: value });
      } catch (e) {
        setPageModeLocal(before);
        throw e;
      }
    });
  };
  const start = useStartScreen(boot.startScreen);
  const [startStatus, runStart] = useSaveState();
  const chooseStart = (value: StartScreen) => {
    const before = startScreenNow();
    setStartScreenLocal(value);
    void runStart(async () => {
      try {
        await mutate({ action: "profile.startScreen", startScreen: value });
      } catch (e) {
        setStartScreenLocal(before);
        throw e;
      }
    });
  };
  const notesLevel = useUpdateNotesLevel();
  const [notesStatus, runNotes] = useSaveState();
  const chooseNotesLevel = (value: UpdateNotesLevel) => {
    const before = updateNotesLevel();
    setUpdateNotesLevelLocal(value);
    void runNotes(async () => {
      try {
        await mutate({ action: "profile.updateNotes", level: value });
      } catch (e) {
        setUpdateNotesLevelLocal(before);
        throw e;
      }
    });
  };
  return (
    <SettingsTabs
      def={SECTION_TABS.appearance}
      label={t("Bereiche von Darstellung & Sprache", "Parts of appearance & language")}
      names={{ display: t("Darstellung", "Appearance"), navigation: t("Seitenleiste & Öffnen", "Sidebar & opening"), "theme-gallery": t("Themes", "Themes"), editing: t("Editor", "Editor") }}
    >
      {(tab) =>
        tab === "theme-gallery" ? (
          <ThemesSection />
        ) : tab === "navigation" ? (
          <>
            <SidebarToolsSettings />
            <SettingGroup id="start" title={t("Beim Öffnen", "On opening")}>
              <SettingRow
                anchor="start-screen"
                label={t("Beim Öffnen auf dem Handy", "When opening on a phone")}
                description={t(
                  "Schnellerfassung: Öffnest du Flowplan auf dem Handy (App, installierte Web-App oder Browser), erscheint zuerst das Erfassen – Titel antippen ist nicht nötig, die Tastatur ist da. Nach dem Sichern geht es mit „Noch eins“ weiter oder mit „Zur App“ in den Arbeitsbereich. Links, Benachrichtigungen und Teilen öffnen weiter ihr Ziel; Tablets und Computer zeigen immer die Startseite. Gilt auf allen Geräten.",
                  "Quick capture: when you open Flowplan on a phone (app, installed web app or browser), capturing comes first – no need to tap the title, the keyboard is up. After saving, “One more” goes on, “To the app” opens the workspace. Links, notifications and sharing still open their target; tablets and computers always show the home page. Applies on all devices.",
                )}
              >
                <SaveState status={startStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Beim Öffnen auf dem Handy", "When opening on a phone")}>
                  {(
                    [
                      ["home", t("Startseite", "Home")],
                      ["capture", t("Schnellerfassung", "Quick capture")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={start === value}>
                      <input type="radio" name="start-screen" checked={start === value} onChange={() => chooseStart(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="page-open"
                label={t("Seiten öffnen", "Open pages")}
                description={t(
                  "Wie ein Klick in Übersichten, Datenbankansichten und Suchergebnissen eine Seite oder einen Eintrag öffnet: ganz, in der Mitte als großes Fenster über der Seite, auf der du bist, oder daneben. Bei „Ganz“ öffnen Einträge so, wie ihre Ansicht es festlegt. Die Seitenleiste öffnet Seiten immer ganz; ein Rechtsklick bietet alle drei Wege an. Gilt auf allen Geräten.",
                  "How a click in overviews, database views and search results opens a page or record: full, centred as a large window over the page you are on, or beside it. With “Full”, records open as their view says. The sidebar always opens pages full; a right click offers all three ways. Applies on all devices.",
                )}
              >
                <SaveState status={openingStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Seiten öffnen", "Open pages")}>
                  {(
                    [
                      ["full", t("Ganz", "Full")],
                      ["center", t("In der Mitte", "Centred")],
                      ["side", t("Daneben", "Beside")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={opening === value}>
                      <input type="radio" name="page-open" checked={opening === value} onChange={() => chooseOpening(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="page-mode"
                label={t("Seiten öffnen zum", "Open pages for")}
                description={t(
                  "Ob Dokumente und Einträge zum Bearbeiten oder im Lesemodus öffnen – dann setzt ein Klick in den Text keinen Cursor. Der Lesemodus-Knopf oben an der Seite schaltet sie um; diese Wahl merkt sich das Gerät für die Seite. Was ein Bereich festlegt, gilt dort vor deiner Wahl. Seiten, die du gerade erstellt hast, öffnen immer zum Bearbeiten. Gilt auf allen Geräten.",
                  "Whether documents and records open for editing or in reading mode – then a click into the text places no cursor. The reading mode button at the top of the page switches it; the device remembers that choice for the page. What a space sets applies there before your choice. Pages you have just created always open for editing. Applies on all devices.",
                )}
              >
                <SaveState status={modeStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Seiten öffnen zum", "Open pages for")}>
                  {(
                    [
                      ["edit", t("Bearbeiten", "Editing")],
                      ["read", t("Lesen", "Reading")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={mode === value}>
                      <input type="radio" name="page-mode" checked={mode === value} onChange={() => chooseMode(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
            </SettingGroup>
          </>
        ) : tab === "editing" ? (
          <>
            <SettingGroup id="editor" title={t("Editor", "Editor")}>
              <SettingRow
                anchor="text-menu"
                label={t("Menü bei Textauswahl", "Menu on text selection")}
                description={t(
                  "Das Menü mit Reaktionen, Formatierung und Kommentieren über markiertem Text. Nur am Computer: beim Markieren mit Maus, Trackpad oder Tastatur, nicht mit dem Finger. Ein Rechtsklick öffnet es immer. Gilt auf allen Geräten.",
                  "The menu with reactions, formatting and comments above selected text. Only on a computer: when selecting with a mouse, trackpad or keyboard, not with a finger. A right click always opens it. Applies on all devices.",
                )}
              >
                <SaveState status={textMenuStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Menü bei Textauswahl", "Menu on text selection")}>
                  {(
                    [
                      ["always", t("Immer", "Always")],
                      ["computer", t("Nur am Computer", "Only on a computer")],
                      ["never", t("Nie", "Never")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={textMenu === value}>
                      <input type="radio" name="text-menu" checked={textMenu === value} onChange={() => chooseTextMenu(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="formatting-toolbar"
                label={t("Formatierungsleiste", "Formatting toolbar")}
                description={t(
                  "Die feste Leiste über dem Text von Seiten und Einträgen. Ausgeblendet bietet das Menü über markiertem Text alle Formatierungen, wie im Fokusmodus. Auf dem Handy bleibt die Leiste über der Tastatur. Gilt auf allen Geräten.",
                  "The fixed bar above the text of pages and records. Hidden, the menu above selected text offers all formatting, as in focus mode. On a phone the bar above the keyboard stays. Applies on all devices.",
                )}
              >
                <SaveState status={toolbarStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Formatierungsleiste", "Formatting toolbar")}>
                  {(
                    [
                      ["show", t("Anzeigen", "Show")],
                      ["hide", t("Ausblenden", "Hide")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={toolbar === value}>
                      <input type="radio" name="formatting-toolbar" checked={toolbar === value} onChange={() => chooseToolbar(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <ToolbarLayoutEditor
                save={(toolbarLayout, base) => mutate({ action: "profile.toolbarLayout", toolbarLayout, base })}
                reload={async () => (await mutate({ action: "profile.toolbarLayoutState" })) as ToolbarLayoutAnswer}
              />
              <SettingRow
                anchor="full-width-pages"
                label={t("Seiten in voller Breite anzeigen", "Show pages at full width")}
                description={t(
                  "Alle Seiten und als Seite geöffneten Einträge nutzen die ganze Breite, als hätte jede „Volle Breite“. Nur deine Ansicht: Die Einstellung der einzelnen Seite bleibt, wie sie ist, und gilt weiter für alle anderen. Gilt auf allen Geräten.",
                  "All pages and records opened as a page use the whole width, as if each had “Full width” on. Only how you see them: each page's own setting stays as it is and still applies for everyone else. Applies on all devices.",
                )}
              >
                <SaveState status={wideStatus} />
                <Switch checked={allWide} label={t("Seiten in voller Breite anzeigen", "Show pages at full width")} onChange={chooseWide} />
              </SettingRow>
              <SettingRow
                anchor="strike-done-tasks"
                label={t("Erledigte Aufgaben durchstreichen", "Strike through done tasks")}
                description={t(
                  "Der Text erledigter Aufgaben wird durchgestrichen – in Dokumenten, Journalen, Einträgen, Meine Aufgaben und den Widgets der Startseite. Aus: Erledigte Aufgaben zeigen nur das Häkchen und blassere Schrift. Das Dokument bleibt, wie es ist; Seiten, die du teilst oder veröffentlichst, sehen andere ebenso. Gilt auf allen Geräten.",
                  "The text of done tasks is struck through – in documents, journals, records, My tasks and the start page's widgets. Off: done tasks show only the tick and fainter text. The document stays as it is; pages you share or publish look the same to others. Applies on all devices.",
                )}
              >
                <SaveState status={strikeStatus} />
                <Switch checked={strikeDone} label={t("Erledigte Aufgaben durchstreichen", "Strike through done tasks")} onChange={chooseStrike} />
              </SettingRow>
              <SettingRow
                anchor="comment-margin"
                label={t("Textkommentare", "Text comments")}
                description={t(
                  "Auf breiten Bildschirmen stehen offene Textkommentare als Karten am Rand neben ihrer Textstelle. Auf schmalen Bildschirmen und Handys stehen sie immer unter dem Dokument. Gilt auf allen Geräten.",
                  "On wide screens open text comments appear as cards in the margin beside their passage. On narrow screens and phones they are always below the document. Applies on all devices.",
                )}
              >
                <SaveState status={marginStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Textkommentare", "Text comments")}>
                  {(
                    [
                      [true, t("Am Rand", "In the margin")],
                      [false, t("Unter dem Dokument", "Below the document")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={String(value)} data-active={margin === value}>
                      <input type="radio" name="comment-margin" checked={margin === value} onChange={() => chooseMargin(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="page-comments"
                label={t("Seitenkommentare", "Page comments")}
                description={t(
                  "Rechts: Die Sprechblase oben öffnet die Kommentare der Seite im Bereich daneben. Über dem Text: Sie stehen unter den Eigenschaften, über die Breite des Textes; bei keinem oder vielen offenen Kommentaren als eine Zeile zum Aufklappen. Bei Einträgen, die als Seite offen sind, stehen sie dann über dem Inhalt. Gilt auf allen Geräten.",
                  "On the right: the speech bubble at the top opens the page's comments in the area beside it. Above the text: they sit below the properties, as wide as the text; with no or many open comments as one line to expand. Records opened as a page then show them above their content. Applies on all devices.",
                )}
              >
                <SaveState status={commentsPlaceStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Seitenkommentare", "Page comments")}>
                  {(
                    [
                      ["side", t("Rechts", "On the right")],
                      ["above", t("Über dem Text", "Above the text")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={commentsPlace === value}>
                      <input type="radio" name="page-comments" checked={commentsPlace === value} onChange={() => chooseCommentsPlace(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="quote-shortcut"
                label={t("„>“ erzeugt", "“>” creates")}
                description={t(
                  "Was „>“ und ein Leerzeichen am Anfang einer leeren Zeile erzeugen. Ein Zitat bekommst du immer mit einem geraden Anführungszeichen (\") und einem Leerzeichen; eingefügtes und importiertes Markdown „> Text“ bleibt ein Zitat. Gilt auf allen Geräten.",
                  "What “>” and a space at the start of an empty line create. A quote is always a straight quotation mark (\") and a space; pasted and imported Markdown “> text” stays a quote. Applies on all devices.",
                )}
              >
                <SaveState status={quoteStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("„>“ erzeugt", "“>” creates")}>
                  {(
                    [
                      ["toggle", t("Aufklappbaren Block", "Toggle")],
                      ["quote", t("Zitat", "Quote")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={quoteMarker === value}>
                      <input type="radio" name="quote-shortcut" checked={quoteMarker === value} onChange={() => chooseQuoteMarker(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SwitchRow
                anchor="block-handles"
                label={t("Griffe immer anzeigen", "Always show block handles")}
                description={t(
                  "Den Griff ⠿ neben jedem Block zeigen, nicht nur am Block unter dem Mauszeiger und am Block mit dem Cursor. Nur auf diesem Gerät.",
                  "Show the ⠿ handle next to every block, not only at the block under the pointer and the block with the caret. On this device only.",
                )}
                checked={handlesAlways}
                onChange={setBlockHandlesAlways}
              />
              <SwitchRow
                anchor="line-numbers"
                label={t("Zeilennummern standardmäßig anzeigen", "Show line numbers by default")}
                description={t(
                  "Für Codeblöcke ohne eigene Einstellung, beim Bearbeiten und Lesen. Nur auf diesem Gerät.",
                  "For code blocks without a setting of their own, when editing and reading. On this device only.",
                )}
                checked={lineNumbers}
                onChange={setLineNumbersByDefault}
              />
              <SettingRow
                anchor="drawio-theme"
                label={t("draw.io-Design", "draw.io theme")}
                description={t(
                  "Hell oder dunkel beim Bearbeiten von draw.io-Diagrammen; Automatisch folgt Flowplan. Nur auf diesem Gerät.",
                  "Light or dark when editing draw.io diagrams; Automatic follows Flowplan. On this device only.",
                )}
              >
                <div className="segmented" role="radiogroup" aria-label={t("draw.io-Design", "draw.io theme")}>
                  {(
                    [
                      ["auto", t("Automatisch", "Automatic")],
                      ["light", t("Hell", "Light")],
                      ["dark", t("Dunkel", "Dark")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={drawio.theme === value}>
                      <input type="radio" name="drawio-theme" checked={drawio.theme === value} onChange={() => setDrawioPref("theme", value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="drawio-ui"
                label={t("draw.io-Oberfläche", "draw.io interface")}
                description={t("Wie draw.io beim Bearbeiten aussieht. Nur auf diesem Gerät.", "How draw.io looks while editing. On this device only.")}
              >
                <Select
                  className={CONTROL.md}
                  name="drawio-ui"
                  aria-label={t("draw.io-Oberfläche", "draw.io interface")}
                  value={drawio.ui}
                  onChange={(e) => setDrawioPref("ui", DRAWIO_UIS.includes(e.target.value as DrawioUi) ? (e.target.value as DrawioUi) : "kennedy")}
                >
                  <option value="kennedy">{t("Standard (Kennedy)", "Standard (Kennedy)")}</option>
                  <option value="min">{t("Minimal", "Minimal")}</option>
                  <option value="sketch">{t("Skizze (Sketch)", "Sketch")}</option>
                </Select>
              </SettingRow>
            </SettingGroup>
            <PostponeSettings />
            <SettingGroup id="help" title={t("Hilfe", "Help")}>
              <SettingRow
                anchor="keyboard-shortcuts"
                label={t("Alle Tastenkürzel", "All keyboard shortcuts")}
                description={
                  keyHints.visible
                    ? !singleKeysOn()
                      ? t(`Die Übersicht öffnet sich überall mit ${keyHints.keys("Mod+/")}.`, `The overview opens anywhere with ${keyHints.keys("Mod+/")}.`)
                      : t(`Die Übersicht öffnet sich überall mit ? oder ${keyHints.keys("Mod+/")}.`, `The overview opens anywhere with ? or ${keyHints.keys("Mod+/")}.`)
                    : t("Für eine angeschlossene Tastatur.", "For an attached keyboard.")
                }
              >
                <button type="button" className="button" onClick={() => window.dispatchEvent(new Event("flowplan:shortcuts"))}>
                  <Keyboard size={16} aria-hidden="true" />
                  {t("Tastenkürzel anzeigen", "Show keyboard shortcuts")}
                </button>
              </SettingRow>
              <SettingRow anchor="introduction" label={t("Einführung ansehen", "Show introduction")} description={t("Die kurze Tour durch Flowplan und die ersten Einstellungen, wie nach dem Erstellen des Kontos.", "The short tour of Flowplan and the first settings, as after creating your account.")}>
                <button type="button" className="button" onClick={() => window.dispatchEvent(new Event("flowplan:onboarding"))}>
                  {t("Einführung starten", "Start introduction")}
                </button>
              </SettingRow>
              <SettingRow
                anchor="update-notes"
                label={t("Neuigkeiten nach Updates", "What’s new after updates")}
                description={t(
                  "Nach einem Update von Flowplan einmal zeigen, was sich geändert hat. Nur Breaking Changes: nur wenn sich etwas so ändert, dass du dich darauf einstellen musst. Gilt auf allen Geräten.",
                  "After Flowplan was updated, show once what changed. Only breaking changes: only when something changes in a way you need to adapt to. Applies on all devices.",
                )}
              >
                <SaveState status={notesStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Neuigkeiten nach Updates", "What’s new after updates")}>
                  {(
                    [
                      ["all", t("Alle anzeigen", "Show all")],
                      ["breaking", t("Nur Breaking Changes", "Only breaking changes")],
                      ["never", t("Nie", "Never")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={notesLevel === value}>
                      <input type="radio" name="update-notes" checked={notesLevel === value} onChange={() => chooseNotesLevel(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="whats-new"
                label={t("Was ist neu", "What’s new")}
                description={t("Die Versionshinweise der letzten Versionen, unabhängig von der Einstellung darüber.", "The release notes of the latest versions, whatever the setting above.")}
              >
                <button type="button" className="button" onClick={openWhatsNew}>
                  <Megaphone size={16} aria-hidden="true" />
                  {t("Was ist neu anzeigen", "Show what’s new")}
                </button>
              </SettingRow>
            </SettingGroup>
          </>
        ) : (
          <>
            <AppearancePreview />
            <SettingGroup id="language" title={t("Sprache und Design", "Language and theme")}>
              <SettingRow anchor="ui-language" label={t("Sprache", "Language")} description={t("Gilt auf allen Geräten, auch für E-Mails und Push-Hinweise.", "Applies on all devices, also to e-mails and push notifications.")}>
                <SaveState status={status} />
                <Select
                  className={`language-select ${CONTROL.lg}`}
                  name="profile-language"
                  aria-label={t("Sprache", "Language")}
                  value={boot.language ?? ""}
                  onChange={(e) => {
                    const value = isLocale(e.target.value) ? e.target.value : null;
                    void run(async () => {
                      await mutate({ action: "profile.language", language: value });
                      if (value) setLocale(value);
                      else clearLocale();
                    });
                  }}
                >
                  <option value="">{`🌐 ${inApp ? t("Automatisch (folgt dem Gerät)", "Automatic (follows the device)") : t("Automatisch (folgt dem Browser)", "Automatic (follows the browser)")}`}</option>
                  {LOCALES.map((l) => (
                    <option key={l} value={l} lang={l}>{`${LANGUAGES[l].flag} ${LANGUAGES[l].name}`}</option>
                  ))}
                </Select>
              </SettingRow>
              <SettingRow
                anchor="clock"
                label={t("Uhrzeit", "Time format")}
                description={t(
                  "Automatisch folgt in der App für iPhone, iPad und Android der 24-Stunden-Einstellung des Geräts, sonst der Sprache. Datumseigenschaften in Datenbanken behalten ihr eigenes Format. Gilt auf allen Geräten.",
                  "Automatic follows the device's 24-hour setting in the iPhone, iPad and Android app, otherwise the language. Date properties in databases keep their own format. Applies on all devices.",
                )}
              >
                <SaveState status={clockStatus} />
                <small className="muted clock-example" aria-live="polite">{clockExample}</small>
                <div className="segmented" role="radiogroup" aria-label={t("Uhrzeit", "Time format")}>
                  {(
                    [
                      ["auto", t("Automatisch", "Automatic")],
                      ["24", t("24 Stunden", "24 hours")],
                      ["12", t("12 Stunden", "12 hours")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={clock === value}>
                      <input type="radio" name="clock" checked={clock === value} onChange={() => chooseClock(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="week-numbers"
                label={t("Kalenderwochen", "Week numbers")}
                description={t(
                  "Die Wochennummern im Kalender der Seitenleiste, im Monat der Startseite und in der Datumsauswahl. Kalenderansichten und „Alle Kalender“ haben einen eigenen Schalter. Gilt auf allen Geräten.",
                  "The week numbers in the sidebar's calendar, the start page's month and the date pickers. Calendar views and “All calendars” have a switch of their own. Applies on all devices.",
                )}
              >
                <SaveState status={weeksStatus} />
                <Switch checked={weeks} label={t("Kalenderwochen", "Week numbers")} onChange={chooseWeeks} />
              </SettingRow>
              <SettingRow
                anchor="color-theme"
                label={t("Design", "Theme")}
                description={t("„Wie das Gerät“ folgt dem Hell- oder Dunkelmodus des Geräts. Nur auf diesem Gerät.", "“Follow device” follows the device's light or dark mode. On this device only.")}
              >
                <div className="segmented" role="radiogroup" aria-label={t("Design", "Theme")}>
                  <label data-active={theme === "system"}>
                    <input type="radio" name="profile-theme" checked={theme === "system"} onChange={() => setTheme("system")} />
                    <CircleHalf size={15} aria-hidden /> {t("Wie das Gerät", "Follow device")}
                  </label>
                  <label data-active={theme === "light"}>
                    <input type="radio" name="profile-theme" checked={theme === "light"} onChange={() => setTheme("light")} />
                    <Sun size={15} aria-hidden /> {t("Hell", "Light")}
                  </label>
                  <label data-active={theme === "dark"}>
                    <input type="radio" name="profile-theme" checked={theme === "dark"} onChange={() => setTheme("dark")} />
                    <Moon size={15} aria-hidden /> {t("Dunkel", "Dark")}
                  </label>
                </div>
              </SettingRow>
              <SettingRow
                anchor="whiteboard-canvas"
                label={t("Whiteboard-Fläche", "Whiteboard canvas")}
                description={t(
                  "„Wie das Gerät“ folgt dem Hell- oder Dunkelmodus des Geräts. Auf der dunklen Fläche erscheinen schwarze Striche und Texte hell, helle Notizen und Formen gedämpft. Nur die Anzeige ändert sich – gespeicherte Farben, die Ansicht der anderen und Exporte bleiben, wie sie sind. Gilt auf allen Geräten.",
                  "“Follow device” follows the device's light or dark mode. On the dark canvas black strokes and text appear light, light notes and shapes toned down. Only the display changes – stored colours, what others see and exports stay as they are. Applies on all devices.",
                )}
              >
                <SaveState status={canvasStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Whiteboard-Fläche", "Whiteboard canvas")}>
                  {(
                    [
                      ["theme", <CircleHalf key="i" size={15} aria-hidden />, t("Wie das Gerät", "Follow device")],
                      ["light", <Sun key="i" size={15} aria-hidden />, t("Hell", "Light")],
                      ["dark", <Moon key="i" size={15} aria-hidden />, t("Dunkel", "Dark")],
                    ] as const
                  ).map(([value, icon, label]) => (
                    <label key={value} data-active={canvas === value}>
                      <input type="radio" name="whiteboard-canvas" checked={canvas === value} onChange={() => chooseCanvas(value)} /> {icon} {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="motion"
                label={t("Animationen", "Animations")}
                description={t(
                  "Normal: Menüs und Dialoge blenden kurz ein, Seitenleisten gleiten herein. Reduziert: nur kurzes Einblenden, nichts gleitet oder wächst. Aus: nichts bewegt sich. Ist auf dem Gerät „Bewegung reduzieren“ an, bleiben Animationen immer aus. Gilt auf allen Geräten.",
                  "Normal: menus and dialogs fade in briefly, side panels slide in. Reduced: only a short fade, nothing slides or grows. Off: nothing moves. With “Reduce motion” on in the device's settings, animations always stay off. Applies on all devices.",
                )}
              >
                <SaveState status={motionStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Animationen", "Animations")}>
                  {(
                    [
                      ["normal", t("Normal", "Normal")],
                      ["reduced", t("Reduziert", "Reduced")],
                      ["off", t("Aus", "Off")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={motion === value}>
                      <input type="radio" name="motion" checked={motion === value} onChange={() => chooseMotion(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="corners"
                label={t("Ecken", "Corners")}
                description={t(
                  "Wie rund die Ecken von Knöpfen, Feldern, Karten, Menüs, Dialogen und Einstellungen sind – überall gleich. Mittel ist der Standard. Gilt auf allen Geräten.",
                  "How round the corners of buttons, fields, cards, menus, dialogs and settings are – the same everywhere. Medium is the default. Applies on all devices.",
                )}
              >
                <SaveState status={cornersStatus} />
                {/* Preview tiles (#1374): each draws one corner at its radius. */}
                <div className="corner-tiles" role="radiogroup" aria-label={t("Ecken", "Corners")}>
                  {(
                    [
                      ["sharp", t("Eckig", "Sharp")],
                      ["medium", t("Mittel", "Medium")],
                      ["round", t("Rund", "Round")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} className="corner-tile" data-active={corners === value}>
                      <input type="radio" name="corners" checked={corners === value} onChange={() => chooseCorners(value)} />
                      <span className="corner-tile-preview" aria-hidden="true" data-corner={value}>
                        <i />
                      </span>
                      <span className="corner-tile-label">{label}</span>
                    </label>
                  ))}
                </div>
              </SettingRow>
              <LookChoiceRows boot={boot} status={lookStatus} save={(b) => runLook(async () => await mutate(b))} />
              <SettingRow
                anchor="font"
                label={t("Schriftart", "Font")}
                description={t(
                  "Die Schrift von Menüs, Texten und Seiten, auch in Einträgen und Kommentaren. Große Überschriften, Code und Seiten in Serif oder Mono behalten ihre Schrift. Standard: die Schrift des Arbeitsbereichs oder Flowplans eigene. Seiten, die du teilst oder veröffentlichst, sehen andere ebenso. Gilt auf allen Geräten.",
                  "The typeface of menus, text and pages, also in records and comments. Large headings, code and pages set in serif or mono keep theirs. Default: the workspace's typeface or Flowplan's own. Pages you share or publish look the same to others. Applies on all devices.",
                )}
              >
                <SaveState status={fontStatus} />
                <PersonalFontSelect boot={boot} onChange={(font) => void runFont(async () => await mutate({ action: "profile.font", font }))} />
              </SettingRow>
              <SettingRow
                anchor="text-size"
                label={t("Textgröße", "Text size")}
                description={t(
                  "Wie groß du den Text von Seiten, Einträgen und Kommentaren liest, mit Überschriften und Code. Groß und Sehr groß gelten auch für Seitenleiste, Menüs und Symbolleisten. Nur für dich: Seiten, die du teilst oder veröffentlichst, sehen andere unverändert. Gilt auf allen Geräten.",
                  "How large you read the text of pages, records and comments, headings and code included. Large and Extra large also apply to the sidebar, menus and toolbars. Only for you: pages you share or publish look unchanged to others. Applies on all devices.",
                )}
              >
                <SaveState status={textSizeStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Textgröße", "Text size")}>
                  {(
                    [
                      ["small", t("Klein", "Small")],
                      ["normal", t("Normal", "Normal")],
                      ["large", t("Groß", "Large")],
                      ["x-large", t("Sehr groß", "Extra large")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={textSize === value}>
                      <input type="radio" name="text-size" checked={textSize === value} onChange={() => chooseTextSize(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="page-icon"
                label={t("Seitensymbol", "Page icon")}
                description={t(
                  "Groß über dem Titel oder klein neben dem Titel in seiner ersten Zeile – weniger Platz über dem Text. Ein Cover bleibt darüber. Titel und Symbol der Seite ändern sich nicht; Seiten, die du teilst oder veröffentlichst, sehen andere ebenso. Gilt auf allen Geräten.",
                  "Large above the title or small next to the title on its first line – less space above the text. A cover stays above it. The page's title and icon do not change; pages you share or publish look the same to others. Applies on all devices.",
                )}
              >
                <SaveState status={pageIconStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Seitensymbol", "Page icon")}>
                  {(
                    [
                      ["above", t("Über dem Titel", "Above the title")],
                      ["inline", t("Neben dem Titel", "Next to the title")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={pageIcon === value}>
                      <input type="radio" name="page-icon" checked={pageIcon === value} onChange={() => choosePageIcon(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              <SettingRow
                anchor="external-link-icon"
                label={t("Symbol bei externen Links", "Icon on external links")}
                description={t(
                  "Ein kleiner Pfeil hinter Links ins Web, in Seiten, Einträgen und Kommentaren. Aus: Links bleiben farbig und unterstrichen. Veröffentlichte Seiten zeigen den Pfeil weiter, gedruckt wird er nie. Gilt auf allen Geräten.",
                  "A small arrow after links to the web, in pages, records and comments. Off: links stay coloured and underlined. Published pages keep showing the arrow; it is never printed. Applies on all devices.",
                )}
              >
                <SaveState status={linkIconStatus} />
                <Switch checked={linkIcon} label={t("Symbol bei externen Links", "Icon on external links")} onChange={chooseLinkIcon} />
              </SettingRow>
              <SettingRow
                anchor="vocabulary-marks"
                label={t("Vokabular markieren", "Mark vocabulary")}
                description={t(
                  "Begriffe aus den Vokabularen deines Arbeitsbereichs sind in Seiten, Einträgen und Whiteboards markiert und zeigen beim Überfahren oder Antippen ihre Erklärung. Aus: Du siehst keine Markierungen, andere schon. Gilt auf allen Geräten.",
                  "Terms from your workspace's vocabularies are marked in pages, records and whiteboards and show their explanation when you hover or tap them. Off: you see no marks, others still do. Applies on all devices.",
                )}
              >
                <SaveState status={vocabularyStatus} />
                <Switch checked={vocabularyMarks} label={t("Vokabular markieren", "Mark vocabulary")} onChange={chooseVocabulary} />
              </SettingRow>
              {embedConsent.google && (
                <SettingRow
                  anchor="google-embeds"
                  label={t("Google-Einbettungen immer laden", "Always load Google embeds")}
                  description={t(
                    "Eingebettete Dateien aus Google Drive, Docs, Tabellen und Präsentationen sowie Google Maps laden sofort statt erst nach einem Klick. Dabei werden Daten an Google übertragen. Veröffentlichte Seiten, Exporte und Druck laden nie von selbst. Gilt auf allen Geräten.",
                    "Embedded files from Google Drive, Docs, Sheets and Slides as well as Google Maps load right away instead of after a click. This sends data to Google. Published pages, exports and print never load on their own. Applies on all devices.",
                  )}
                >
                  <SaveState status={googleStatus} />
                  <Switch checked={embedConsent.always} label={t("Google-Einbettungen immer laden", "Always load Google embeds")} onChange={chooseGoogle} />
                </SettingRow>
              )}
              {!!nextcloudConsent.servers?.length && (
                <SettingRow
                  anchor="nextcloud-embeds"
                  label={t("Nextcloud-Einbettungen immer laden", "Always load Nextcloud embeds")}
                  description={t(
                    "Eingebettete Nextcloud-Freigaben laden sofort statt erst nach einem Klick. Dabei ruft Flowplan die Datei vom Nextcloud-Server ab. Freigaben mit Passwort, veröffentlichte Seiten, Exporte und Druck laden nie von selbst. Gilt auf allen Geräten.",
                    "Embedded Nextcloud shares load right away instead of after a click. Flowplan then fetches the file from the Nextcloud server. Shares with a password, published pages, exports and print never load on their own. Applies on all devices.",
                  )}
                >
                  <SaveState status={nextcloudStatus} />
                  <Switch checked={nextcloudConsent.always} label={t("Nextcloud-Einbettungen immer laden", "Always load Nextcloud embeds")} onChange={chooseNextcloud} />
                </SettingRow>
              )}
              <SettingRow
                anchor="discovery"
                label={t("Verwandte Seiten und Rückverweise", "Related pages and backlinks")}
                description={
                  discovery.own
                    ? t(
                        "Unter Seiten und Einträgen. Ausgeschaltet wird ein Bereich weder angezeigt noch geladen. Du hast selbst gewählt; „Standard“ übernimmt wieder den Standard des Arbeitsbereichs. Gilt auf allen Geräten.",
                        "Below pages and records. Turned off, a panel is neither shown nor loaded. You chose yourself; “Default” goes back to the workspace’s default. Applies on all devices.",
                      )
                    : t(
                        "Unter Seiten und Einträgen. Ausgeschaltet wird ein Bereich weder angezeigt noch geladen. Es gilt der Standard des Arbeitsbereichs; sobald du umschaltest, gilt deine eigene Auswahl. Gilt auf allen Geräten.",
                        "Below pages and records. Turned off, a panel is neither shown nor loaded. The workspace’s default applies; once you switch, your own choice applies. Applies on all devices.",
                      )
                }
              >
                <SaveState status={discoveryStatus} />
                {discovery.own && (
                  <button type="button" className="button compact" onClick={() => void runDiscovery(() => saveOwnDiscoveryPanels(mutate, null))}>
                    {t("Standard", "Default")}
                  </button>
                )}
              </SettingRow>
              <SwitchRow
                anchor="discovery-related"
                label={t("Verwandte Seiten", "Related pages")}
                description={t("Seiten mit ähnlichem Inhalt, gemeinsamen Verweisen oder Tags.", "Pages with similar content, shared links or tags.")}
                checked={discovery.shown.related}
                onChange={(on) => void runDiscovery(() => setOwnDiscoveryPanel(mutate, "related", on))}
              />
              <SwitchRow
                anchor="discovery-backlinks"
                label={t("Verlinkt von", "Linked from")}
                description={t("Seiten, die hierher verlinken, und bei Einträgen „Verknüpft von“.", "Pages that link here and, for records, the records and pages that link to them.")}
                checked={discovery.shown.backlinks}
                onChange={(on) => void runDiscovery(() => setOwnDiscoveryPanel(mutate, "backlinks", on))}
              />
              <SwitchRow
                anchor="discovery-mentions"
                label={t("Nicht verlinkte Erwähnungen", "Unlinked mentions")}
                description={t("Seiten, die den Titel nennen, ohne zu verlinken – mit „Verlinken“.", "Pages that mention the title without linking to it – with “Link”.")}
                checked={discovery.shown.mentions}
                onChange={(on) => void runDiscovery(() => setOwnDiscoveryPanel(mutate, "mentions", on))}
              />
              {/* What the three leave out and how they show the rest (#2011). */}
              <DiscoveryListSettings />
              <SettingRow
                anchor="subpage-list"
                label={t("Unterseiten-Liste", "Sub-page list")}
                description={t(
                  "Die Liste der Unterseiten unter Seiten und unter dem Inhalt von Einträgen. „Nur nicht verlinkte“ lässt Unterseiten weg, die der Text schon verlinkt, erwähnt oder einbettet; ist jede verlinkt, verschwindet die Liste. Im Seitenbaum bleiben alle Unterseiten. Gilt auf allen Geräten.",
                  "The list of sub-pages below pages and below the content of records. “Only unlinked” leaves out sub-pages the text already links, mentions or embeds; when every one is linked, the list disappears. The page tree keeps all sub-pages. Applies on all devices.",
                )}
              >
                <SaveState status={subpageListStatus} />
                <div className="segmented" role="radiogroup" aria-label={t("Unterseiten-Liste", "Sub-page list")}>
                  {(
                    [
                      ["all", t("Immer zeigen", "Always show")],
                      ["unlinked", t("Nur nicht verlinkte", "Only unlinked")],
                      ["hide", t("Ausblenden", "Hide")],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} data-active={subpageList === value}>
                      <input type="radio" name="subpage-list" checked={subpageList === value} onChange={() => chooseSubpageList(value)} /> {label}
                    </label>
                  ))}
                </div>
              </SettingRow>
              {/* Only in the app (iPhone, iPad, Android) that takes the choice:
                  in Safari the edge is always its back swipe, in browsers on
                  Android the system's (lib/edge-swipe.ts). */}
              {edgeSwipeChoosable && (
                <SettingRow
                  anchor="edge-swipe"
                  label={t("Wischen vom linken Rand", "Swipe from the left edge")}
                  description={
                    // With "Zurück" the right edge goes forward again (#647) –
                    // where the app lets the page have it (lib/forward-swipe.ts).
                    forwardSwipe
                      ? t(
                          "Zurück: Das Wischen ganz am Rand geht einen Schritt zurück, die Seitenleiste öffnet ein Wischen etwas weiter innen; vom rechten Rand gewischt geht es wieder vorwärts. Seitenleiste öffnen: Die Seitenleiste kommt über die Seite, nichts wird verlassen – zurück geht es mit den Pfeilen oben links. Nur auf diesem Gerät.",
                          "Back: a swipe right at the edge goes one step back, a swipe a little further in opens the sidebar, and a swipe from the right edge goes forward again. Open sidebar: the sidebar comes in over the page and nothing is left – the arrows at the top left go back. On this device only.",
                        )
                      : t(
                          "Zurück: Das Wischen ganz am Rand geht einen Schritt zurück, die Seitenleiste öffnet ein Wischen etwas weiter innen. Seitenleiste öffnen: Die Seitenleiste kommt über die Seite, nichts wird verlassen – zurück geht es mit den Pfeilen oben links. Nur auf diesem Gerät.",
                          "Back: a swipe right at the edge goes one step back, a swipe a little further in opens the sidebar. Open sidebar: the sidebar comes in over the page and nothing is left – the arrows at the top left go back. On this device only.",
                        )
                  }
                >
                  <div className="segmented" role="radiogroup" aria-label={t("Wischen vom linken Rand", "Swipe from the left edge")}>
                    {(
                      [
                        ["back", t("Zurück", "Back")],
                        ["drawer", t("Seitenleiste öffnen", "Open sidebar")],
                      ] as const
                    ).map(([value, label]) => (
                      <label key={value} data-active={edgeSwipe === value}>
                        <input type="radio" name="edge-swipe" checked={edgeSwipe === value} onChange={() => setEdgeSwipePref(value)} /> {label}
                      </label>
                    ))}
                  </div>
                </SettingRow>
              )}
            </SettingGroup>
          </>
        )
      }
    </SettingsTabs>
  );
}

// "Schriftart" (#512, lib/personal-font.ts): each choice shown in its own
// face, as in a workspace's look (components/settings/user/workspace-look.tsx).
// The @font-face rules are only declared here; a browser downloads a face
// when the open list shows text in it.
function PersonalFontSelect({ boot, onChange }: { boot: Bootstrap; onChange: (font: string | null) => void }) {
  const t = useT();
  const value = personalFontOf(boot.uiFont) ?? "";
  // What "Standard" means for this person: the workspace's interface font
  // (unless they chose Flowplan's own look or their own colours), else Flowplan's.
  const workspaceUi = boot.plainLook || boot.lookChoice === "own" ? undefined : boot.look?.theme?.fonts?.ui;
  const custom = customFontId(workspaceUi);
  const customFont = custom ? boot.look?.fonts.find((f) => f.id === custom) : undefined;
  const standardRef = workspaceUi && (!custom || customFont) ? workspaceUi : DEFAULT_FONTS.ui;
  const standardName =
    standardRef === SYSTEM_FONT ? t("Systemschrift", "System font") : customFont && standardRef === workspaceUi ? customFont.name : (bundledFont(standardRef)?.name ?? standardRef);
  const faces = PERSONAL_FONTS.map(bundledFontFaces).filter(Boolean).join("\n");
  // Flowplan's own face is a choice of its own only where "Standard" means
  // another (a workspace's) – or when it was chosen.
  const group = (category: "sans" | "serif") =>
    PERSONAL_FONTS.filter((id) => id !== SYSTEM_FONT && bundledFont(id)?.category === category && (id !== DEFAULT_FONTS.ui || standardRef !== DEFAULT_FONTS.ui || id === value));
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: faces }} />
      <Select
        className={CONTROL.lg}
        name="profile-font"
        aria-label={t("Schriftart", "Font")}
        value={value}
        onChange={(e) => onChange(personalFontOf(e.target.value))}
      >
        <option value="" data-font={fontStack("ui", standardRef, customFont) ?? undefined}>{`${t("Standard", "Default")} (${standardName})`}</option>
        <option value={SYSTEM_FONT} data-font={fontStack("ui", SYSTEM_FONT) ?? undefined}>
          {t("Systemschrift", "System font")}
        </option>
        {(
          [
            ["sans", t("Serifenlos", "Sans serif")],
            ["serif", t("Mit Serifen", "Serif")],
          ] as const
        ).map(([category, label]) => (
          <optgroup key={category} label={label}>
            {group(category).map((id) => (
              <option key={id} value={id} data-font={fontStack("ui", id) ?? undefined}>
                {bundledFont(id)!.name}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
    </>
  );
}

// "Darstellung in Arbeitsbereichen" (#796, lib/workspace-theme.ts shownLook):
// the workspace's look, Flowplan's own, or this person's own accent and
// background – the same pickers as the workspace's look. Each choice is
// saved at once; the colour picker's drag is saved when it rests. Only the
// colour that changed is sent (`patch`, #945): the server merges it into
// the colours as stored, so an accent changed meanwhile in another tab or
// app is not put back by changing the background here. What waits is sent
// when the dialog closes or the page is left, not dropped.
function LookChoiceRows({ boot, status, save }: { boot: Bootstrap; status: ReturnType<typeof useSaveState>[0]; save: (b: Record<string, unknown>) => Promise<unknown> }) {
  const t = useT();
  const choice: LookChoice = boot.lookChoice ?? (boot.plainLook ? "flowplan" : "workspace");
  const [own, setOwn] = useState<PersonalLook>(boot.personalLook ?? { accent: SWATCHES[0] });
  const ownRef = useRef(own);
  ownRef.current = own;
  const saveRef = useRef(save);
  saveRef.current = save;
  // Saves on their way: a bootstrap loaded meanwhile may be older.
  const sending = useRef(0);
  const [patcher] = useState(() => {
    const p: PendingPatch<Partial<PersonalLook>> = pendingPatch((patch) => {
      sending.current++;
      // `look`: the base only while no colours are stored yet.
      void saveRef.current({ action: "profile.personalLook", patch, look: ownRef.current }).then((result) => {
        sending.current--;
        // The colours as merged by the server, unless more changes wait.
        const saved = (result as { personalLook?: PersonalLook | null } | undefined)?.personalLook;
        if (saved && !sending.current && !p.waiting()) setOwn(saved);
      });
    });
    return p;
  });
  // Colours changed in another tab or app arrive with the bootstrap.
  useEffect(() => {
    if (boot.personalLook && !patcher.waiting() && !sending.current) setOwn(boot.personalLook);
  }, [boot.personalLook, patcher]);
  useEffect(() => {
    const leave = () => patcher.flush();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      patcher.flush();
    };
  }, [patcher]);
  const saveOwn = (change: Partial<PersonalLook>, wait = 0) => {
    setOwn((now) => ({ ...now, ...change }));
    patcher.change(change, wait);
  };
  const choose = (next: LookChoice) => (next === "own" ? saveOwn({}) : void save({ action: "profile.plainLook", plain: next === "flowplan" }));
  const label = t("Darstellung in Arbeitsbereichen", "Look in workspaces");
  return (
    <>
      <SettingRow
        anchor="workspace-look"
        label={label}
        description={t(
          "Die Darstellung, die Eigentümer für ihren Arbeitsbereich gewählt haben, Flowplans eigene oder deine eigene Akzentfarbe mit Hintergrund – nur für dich, in allen Arbeitsbereichen und auf allen Geräten.",
          "The look owners chose for their workspace, Flowplan's own, or your own accent colour and background – just for you, in every workspace and on all devices.",
        )}
      >
        <SaveState status={status} />
        <div className="segmented" role="radiogroup" aria-label={label}>
          {(
            [
              ["workspace", t("Arbeitsbereich", "Workspace")],
              ["flowplan", t("Flowplan", "Flowplan")],
              ["own", t("Eigene", "Your own")],
            ] as const
          ).map(([value, text]) => (
            <label key={value} data-active={choice === value}>
              <input type="radio" name="look-choice" checked={choice === value} onChange={() => choose(value)} /> {text}
            </label>
          ))}
        </div>
      </SettingRow>
      {choice === "own" && (
        <SettingRow
          label={t("Deine Farben", "Your colours")}
          description={t(
            "Statt Akzentfarbe, Hintergrund, Schriften und Logo-Farbe des Arbeitsbereichs; deine Schriftart bleibt. Für die Lesbarkeit angepasst wie die eines Arbeitsbereichs.",
            "Instead of the workspace's accent colour, background, typefaces and logo colour; your font stays. Adjusted for readability like a workspace's.",
          )}
          wide
        >
          <div className="personal-look">
            <AccentPicker value={own.accent} background={own.background} onChange={(accent) => accent && saveOwn({ accent }, 400)} />
            <BackgroundPicker value={own.background} onChange={(background) => saveOwn({ background })} />
          </div>
        </SettingRow>
      )}
    </>
  );
}
