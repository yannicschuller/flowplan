"use client";
// The keyboard shortcuts of the app as one overlay: opened with "?" (outside
// of inputs), ⌘/Ctrl + /, the command "Tastenkürzel", the "?" in the
// sidebar tools and the link in Settings → Konto. The global shortcuts can
// be changed here ("Ändern" records a new combination); they are stored per
// person (command shortcuts.save) and applied by modules/ui/keymap.ts. Shortcuts of
// the page tree, the editor, presentations and the split view are fixed and
// listed for reference.
import { hardwareKeyboardUsed, useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { useTimeout, useEventListener } from "@/modules/ui/ui/browser-effects";
import { useRef, useState } from "react";
import { ArrowCounterClockwise, MagnifyingGlass, PencilSimple, Warning, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, reportError } from "@/modules/ui/ui/ui";
import {
  actionsUsing,
  ALL_SHORTCUTS,
  chordFromEvent,
  chordsFor,
  chordUsers,
  cleanOverrides,
  comboFromEvent,
  conflictsOf,
  DEFAULT_KEYMAP,
  formatChord,
  formatCombo,
  isDigitAction,
  needsModifier,
  SEQUENCE_TIMEOUT_MS,
  resolveKeymap,
  shortcutChange,
  withoutTaken,
  type AnyShortcut,
  type Conflict,
  type DigitAction,
  type Keymap,
  type KeymapOverrides,
  type ShortcutChange,
} from "@/modules/ui/keymap";
import { shortcutMatches } from "@/modules/app-shell/shortcut-search";
import { desktopApp } from "@/modules/ui/native-app";

type T = (de: string, en: string) => string;
// The German and English names as well, for the search (#204).
const inGerman: T = (de) => de;
const inEnglish: T = (_de, en) => en;

export function actionLabel(action: AnyShortcut, t: T): string {
  switch (action) {
    case "search":
      return t("Suchen und Befehle", "Search and commands");
    case "find":
      return t("Auf der Seite suchen", "Find on page");
    case "newPage":
      return t("Neue Seite", "New page");
    case "capture":
      return t("Schnell erfassen", "Quick capture");
    case "shortcuts":
      return t("Diese Übersicht", "This overview");
    case "readMode":
      return t("Lesen oder bearbeiten umschalten", "Switch between reading and editing");
    case "sidebar":
      return t("Seitenleiste ein- oder ausblenden", "Show or hide the sidebar");
    case "docList":
      return t("Dokumentliste ein- oder ausblenden", "Show or hide the document list");
    case "focusMode":
      return t("Fokusmodus ein oder aus", "Focus mode on or off");
    case "comments":
      return t("Kommentare ein- oder ausblenden", "Show or hide comments");
    case "ask":
      return t("KI fragen öffnen oder schließen", "Open or close Ask AI");
    case "theme":
      return t("Helles oder dunkles Design", "Light or dark theme");
    case "splitView":
      return t("Geteilte Ansicht öffnen oder schließen", "Open or close the split view");
    case "present":
      return t("Dokument präsentieren", "Present the document");
    case "journalToday":
      return t("Journal: heutigen Tag öffnen", "Journal: open today");
    case "foldAll":
      return t("Alle Abschnitte einklappen", "Collapse all sections");
    case "unfoldAll":
      return t("Alle Abschnitte ausklappen", "Expand all sections");
    case "back":
      return t("Zurück zur vorherigen Seite", "Back to the previous page");
    case "forward":
      return t("Vorwärts zur nächsten Seite", "Forward to the next page");
    case "study":
      return t("Lernen: fällige Karten öffnen", "Study: open the due cards");
    case "goTasks":
      return t("Gehe zu: Meine Aufgaben", "Go to: My tasks");
    case "goHome":
      return t("Gehe zu: Startseite", "Go to: Home");
    case "goInbox":
      return t("Gehe zu: Posteingang", "Go to: Inbox");
    // The digit chords (modules/app-shell/workspace-shortcuts.ts): the chord changes,
    // the digits stay.
    case "workspaceDigits":
      return t("Arbeitsbereich 1–9 öffnen", "Open workspace 1–9");
    case "tabDigits":
      return t("Tab 1–9 (Desktop-App)", "Tab 1–9 (desktop app)");
    case "favoriteDigits":
      return t("Favorit 1–9 öffnen", "Open favourite 1–9");
  }
}

// i18n-table: 1 – [German, English] pairs
const editorLabels = {
  underline: ["Unterstreichen", "Underline"],
  strike: ["Durchstreichen", "Strikethrough"],
  code: ["Code im Text", "Inline code"],
  highlight: ["Markieren", "Highlight"],
  spoiler: ["Verdecken", "Spoiler"],
  cloze: ["Lücke (Lernkarte)", "Cloze (flashcard)"],
  heading: ["Überschrift", "Heading"],
  orderedList: ["Nummerierte Liste", "Numbered list"],
  bulletList: ["Aufzählung", "Bulleted list"],
  taskList: ["Aufgabenliste", "Task list"],
  blockquote: ["Zitat", "Quote"],
  codeBlock: ["Codeblock", "Code block"],
  undo: ["Rückgängig", "Undo"],
  redo: ["Wiederholen", "Redo"],
  superscript: ["Hochgestellt", "Superscript"],
  subscript: ["Tiefgestellt", "Subscript"],
  moveBlock: ["Block verschieben", "Move the block"],
  paragraph: ["Text", "Text"],
  footnote: ["Fußnote", "Footnote"],
  comment: ["Textkommentar", "Text comment"],
  bold: ["Fett", "Bold"],
  italic: ["Kursiv", "Italic"],
  center: ["Text zentrieren", "Centre the text"],
  ai: ["KI-Schreibassistent", "AI writing assistant"],
  foldSection: ["Abschnitt (in der Überschrift) oder aufklappbaren Block ein- oder ausklappen", "Collapse or expand the section (in the heading) or the toggle"],
  blockLink: ["Link zum Block kopieren", "Copy link to block"],
  taskStatus: ["Aufgabe erstellen oder ihren Status wechseln", "Make a task or change its status"],
};
const hasEditorLabel = (id: string): id is keyof typeof editorLabels => Object.hasOwn(editorLabels, id);
function conflictText(conflict: Conflict, t: T) {
  if (conflict.kind === "action")
    return t(`Auch belegt durch „${actionLabel(conflict.with, t)}“.`, `Also used by “${actionLabel(conflict.with, t)}”.`);
  if (conflict.kind === "editor") {
    const name = hasEditorLabel(conflict.with) ? t(editorLabels[conflict.with][0], editorLabels[conflict.with][1]) : "";
    return name
      ? t(`Im Editor schon belegt („${name}“) – dort gilt beides.`, `Already used in the editor (“${name}”) – both apply there.`)
      : t("Im Editor schon belegt – dort gilt beides.", "Already used in the editor – both apply there.");
  }
  return t("Der Browser behält diese Kombination meist für sich.", "The browser usually keeps this combination for itself.");
}

export type ShortcutGroup = { title: string; items: { label: string; keys: string[] }[] };

// The fixed shortcuts (not changeable), for this overview.
export function fixedShortcutGroups(t: T, ai: boolean, mac: boolean, map: Keymap = DEFAULT_KEYMAP): ShortcutGroup[] {
  const k = (combo: string) => formatCombo(combo, mac);
  const desktop = !!desktopApp();
  // Holding a digit chord shows the numbers (#991): "Hold ⌥ ⌘".
  const held = (action: DigitAction) =>
    chordsFor(map, action, mac).map((chord) => t(`${formatChord(chord, mac)} halten`, `Hold ${formatChord(chord, mac)}`));
  return [
    {
      // The destination search of quick capture (the desktop app's window)
      // and of "Aufgabe hinzufügen …" in My tasks (#1023,
      // modules/capture/capture-target-keys.ts); next to the "Schnell erfassen" shortcut above.
      title: t("Schnell erfassen und „Aufgabe hinzufügen …“", "Quick capture and “Add a task …”"),
      items: [
        { label: t("Ziel suchen (Seite, Datenbank, Journal)", "Search the destination (page, database, journal)"), keys: ["Tab"] },
        { label: t("Nächstes / vorheriges Ziel", "Next / previous destination"), keys: [k("Alt+ArrowDown"), k("Alt+ArrowUp")] },
        { label: t("In der Zielsuche: bewegen / übernehmen / zurück", "In the destination search: move / take / back"), keys: ["↑", "↓", "↵", "Tab", "Esc"] },
      ],
    },
    {
      title: t("Seitenbaum", "Page tree"),
      items: [
        { label: t("Zwischen Seiten bewegen", "Move between pages"), keys: ["↑", "↓"] },
        { label: t("Unterseiten öffnen oder schließen", "Expand or collapse sub-pages"), keys: ["→", "←"] },
        { label: t("Seite öffnen", "Open the page"), keys: ["↵"] },
        { label: t("In neuem Tab öffnen", "Open in a new tab"), keys: [mac ? t("⌘ + Klick", "⌘ + click") : t("Ctrl + Klick", "Ctrl + click"), t("Mittlere Maustaste", "Middle mouse button")] },
        { label: t("In geteilter Ansicht öffnen", "Open in split view"), keys: [mac ? t("⌘ ⇧ + Klick", "⌘ ⇧ + click") : t("Ctrl + Shift + Klick", "Ctrl + Shift + click")] },
        { label: t("Seiten auswählen", "Select pages"), keys: [mac ? t("⇧ + Klick", "⇧ + click") : t("Shift + Klick", "Shift + click")] },
      ],
    },
    {
      title: t("Editor", "Editor"),
      items: [
        { label: t("Blöcke und Befehle", "Blocks and commands"), keys: ["/"] },
        { label: t("Personen, Seiten und Daten erwähnen", "Mention people, pages and dates"), keys: ["@"] },
        { label: t("Fett / Kursiv / Unterstrichen", "Bold / italic / underline"), keys: [k("Mod+B"), k("Mod+I"), k("Mod+U")] },
        { label: t("Durchstreichen", "Strikethrough"), keys: [k("Mod+Shift+S")] },
        { label: t("Markieren", "Highlight"), keys: [k("Mod+Shift+H")] },
        { label: t("Verdecken (Spoiler)", "Hide (spoiler)"), keys: [k("Mod+Alt+H")] },
        { label: t("Lücke für Lernkarten: neue Nummer / gleiche Nummer wie die vorige", "Flashcard cloze: new number / same number as the one before"), keys: [k("Mod+Alt+G"), k("Mod+Alt+Shift+G")] },
        { label: t("Überschrift 1–3", "Heading 1–3"), keys: [k("Mod+Alt+1"), k("Mod+Alt+2"), k("Mod+Alt+3")] },
        { label: t("Text zentrieren", "Centre the text"), keys: [k("Mod+Shift+E")] },
        { label: t("Fußnote", "Footnote"), keys: [k("Mod+Alt+F")] },
        { label: t("Textkommentar", "Text comment"), keys: [k("Mod+Alt+M")] },
        { label: t("Zeile zur Aufgabe machen, dann Status wechseln: offen → in Arbeit → erledigt", "Turn the line into a task, then change its status: open → in progress → done"), keys: [k("Mod+L")] },
        { label: t("Block verschieben", "Move the block"), keys: [k("Mod+Shift+ArrowUp"), k("Mod+Shift+ArrowDown")] },
        { label: t("Abschnitt (in der Überschrift) oder aufklappbaren Block ein- oder ausklappen", "Collapse or expand the section (in the heading) or the toggle"), keys: [k("Mod+Alt+Enter")] },
        // Formulas (#446).
        { label: t("Formel im Satz: zwischen Dollarzeichen schreiben", "Inline formula: write it between dollar signs"), keys: ["$x^2$"] },
        { label: t("Formelblock: $$ in einer leeren Zeile, dann Leertaste oder Enter", "Formula block: $$ in an empty line, then Space or Enter"), keys: ["$$"] },
        { label: t("Im Formeldialog einfügen oder speichern (Inline-Formel: auch Enter)", "Insert or save in the formula dialog (inline formula: Enter too)"), keys: [k("Mod+Enter")] },
        { label: t("Rückgängig / Wiederholen", "Undo / redo"), keys: [k("Mod+Z"), k("Mod+Shift+Z")] },
        { label: t("Seitenlink in neuem Tab öffnen", "Open a page link in a new tab"), keys: [mac ? t("⌘ + Klick", "⌘ + click") : t("Ctrl + Klick", "Ctrl + click")] },
        { label: t("Seitenlink in geteilter Ansicht öffnen", "Open a page link in split view"), keys: [mac ? t("⌘ ⇧ + Klick", "⌘ ⇧ + click") : t("Ctrl + Shift + Klick", "Ctrl + Shift + click")] },
        ...(ai ? [{ label: t("KI-Schreibassistent", "AI writing assistant"), keys: [k("Mod+J")] }] : []),
      ],
    },
    {
      // modules/tasks/ui/my-tasks.tsx: the search (#865), the selection (#971)
      // and bringing back what was ticked off (#1026) – not while typing.
      title: t("Meine Aufgaben", "My tasks"),
      items: [
        { label: t("Suchen", "Search"), keys: ["/"] },
        { label: t("Aufgaben auswählen / einen Bereich auswählen", "Select tasks / select a range"), keys: [mac ? t("⌘ + Klick", "⌘ + click") : t("Ctrl + Klick", "Ctrl + click"), mac ? t("⇧ + Klick", "⇧ + click") : t("Shift + Klick", "Shift + click")] },
        { label: t("Suche leeren oder Auswahl aufheben", "Clear the search or the selection"), keys: ["Esc"] },
        { label: t("Zuletzt abgehakte Aufgabe zurückholen (nochmal: die davor)", "Bring back the task ticked off last (again: the one before)"), keys: [k("Mod+Z")] },
      ],
    },
    {
      // The mail client (modules/mail/ui/mail-view.tsx, docs/specs/mail.md):
      // single keys while no field has the focus.
      title: t("Mail", "Mail"),
      items: [
        { label: t("Nächste / vorige Mail", "Next / previous mail"), keys: ["J", "K"] },
        { label: t("Antworten / allen antworten / weiterleiten", "Reply / reply all / forward"), keys: ["R", "A", "F"] },
        { label: t("Archivieren / löschen", "Archive / delete"), keys: ["E", "#"] },
        { label: t("Markieren / als ungelesen markieren", "Flag / mark as unread"), keys: ["S", "U"] },
        { label: t("Neue Mail / suchen", "New mail / search"), keys: ["C", "/"] },
        { label: t("Mail senden", "Send the mail"), keys: [k("Mod+Enter")] },
        { label: t("Mail schließen", "Close the mail"), keys: ["Esc"] },
      ],
    },
    {
      // A flashcard session (modules/study/ui/focus.tsx, modules/ui/keymap.ts STUDY_KEYS).
      title: t("Lernkarten", "Flashcards"),
      items: [
        { label: t("Antwort zeigen; aufgedeckt: Gut oder der Vorschlag", "Show the answer; revealed: Good or the suggestion"), keys: [t("Leertaste", "Space"), "↵"] },
        { label: t("Nochmal / Schwer / Gut / Leicht", "Again / Hard / Good / Easy"), keys: ["1", "2", "3", "4"] },
        { label: t("Multiple Choice: Antwort wählen", "Multiple choice: pick an answer"), keys: ["A", "…", "E"] },
        { label: t("Hinweis zeigen", "Show the hint"), keys: ["H"] },
        { label: t("Letzte Wertung rückgängig", "Undo the last rating"), keys: ["Z", k("Mod+Z")] },
        { label: t("Sitzung beenden", "End the session"), keys: ["Esc"] },
      ],
    },
    {
      title: t("Präsentation", "Presentation"),
      items: [
        { label: t("Nächste Folie", "Next slide"), keys: ["→", "↓", t("Leertaste", "Space"), "↵", "Page Down"] },
        { label: t("Vorherige Folie", "Previous slide"), keys: ["←", "↑", k("Backspace"), "Page Up"] },
        { label: t("Erste / letzte Folie", "First / last slide"), keys: ["Home", "End"] },
        { label: t("Präsentation beenden", "End the presentation"), keys: ["Esc"] },
      ],
    },
    {
      // The canvas of workflow pages (modules/workflows/ui/canvas.tsx).
      title: t("Workflow-Fläche", "Workflow canvas"),
      items: [
        { label: t("Zwischen Knoten bewegen", "Move between nodes"), keys: ["Tab", k("Shift+Tab")] },
        { label: t("Einstellungen des Knotens öffnen", "Open the node's settings"), keys: ["↵"] },
        { label: t("Knoten verschieben (Umschalt: weiter)", "Move the node (Shift: further)"), keys: ["←", "→", "↑", "↓"] },
        { label: t("Knoten dahinter anfügen / verbinden", "Append a node / connect"), keys: ["A", "C"] },
        { label: t("Knoten duplizieren / löschen", "Duplicate / delete the node"), keys: [k("Mod+D"), t("Entf", "Delete||key")] },
        { label: t("Liste / Ansicht einpassen", "List / fit the view"), keys: ["L", "F"] },
        { label: t("Rückgängig / Wiederholen", "Undo / redo"), keys: [k("Mod+Z"), k("Mod+Y")] },
      ],
    },
    {
      // An open record of a database (#1200, modules/databases/ui/record-pager.tsx):
      // not while typing in a field or the editor.
      title: t("Geöffneter Eintrag einer Datenbank", "Open database record"),
      items: [
        { label: t("Vorheriger / nächster Eintrag der Ansicht", "Previous / next record of the view"), keys: [k("Alt+ArrowUp"), k("Alt+ArrowDown"), "K", "J"] },
        { label: t("Seitenleiste daneben: vorheriger / nächster Eintrag", "Side peek beside the view: previous / next record"), keys: ["↑", "↓"] },
        { label: t("Eintrag schließen", "Close the record"), keys: ["Esc"] },
      ],
    },
    {
      // The timeline view of a database while it has the focus
      // (modules/databases/ui/timeline-frame.tsx, #390).
      title: t("Timeline", "Timeline"),
      items: [
        { label: t("Zu heute springen", "Jump to today"), keys: ["T"] },
        { label: t("Alles einpassen", "Fit everything"), keys: ["F"] },
        { label: t("Vergrößern / verkleinern", "Zoom in / out"), keys: ["+", "−"] },
        { label: t("Zoomen um den Mauszeiger", "Zoom around the pointer"), keys: [mac ? t("⌘ + Mausrad", "⌘ + mouse wheel") : t("Ctrl + Mausrad", "Ctrl + mouse wheel"), t("Zwei Finger", "Two fingers")] },
        { label: t("Eintrag um einen Tag verschieben (Umschalt: Ende, Strg: Beginn)", "Move the record by a day (Shift: end, Ctrl: start)"), keys: [k("Alt+ArrowLeft"), k("Alt+ArrowRight")] },
      ],
    },
    {
      // The workspaces in the person's own order (#991, modules/app-shell/workspace-
      // shortcuts.ts); their digit chord is changeable above.
      title: t("Arbeitsbereiche", "Workspaces"),
      items: [
        ...(held("workspaceDigits").length ? [{ label: t("Nummern der Arbeitsbereiche zeigen", "Show the workspaces' numbers"), keys: held("workspaceDigits") }] : []),
        { label: t("Arbeitsbereich im Menü verschieben (fokussiert)", "Move a workspace in the menu (focused)"), keys: [k("Alt+ArrowUp"), k("Alt+ArrowDown")] },
      ],
    },
    {
      // The sidebar's tabs (#1082, modules/chat/sidebar-tabs.ts): the 1st … 3rd tab
      // shown. Not ⌘/Ctrl + digit – the browser's and the desktop app's tabs.
      title: t("Seitenleiste", "Sidebar"),
      items: [
        { label: t("Tab Seiten / Chat / Kalender", "Pages / Chat / Calendar tab"), keys: [k("Alt+1"), k("Alt+2"), k("Alt+3")] },
        { label: t("Zwischen den Tabs der Seitenleiste bewegen (Tab fokussiert)", "Move between the sidebar's tabs (tab focused)"), keys: ["←", "→", "Home", "End"] },
      ],
    },
    ...(held("favoriteDigits").length
      ? [
          {
            // The favourites in the sidebar; their digit chord is changeable above.
            title: t("Favoriten", "Favourites"),
            items: [{ label: t("Nummern der Favoriten zeigen (Seitenleiste)", "Show the favourites' numbers (sidebar)"), keys: held("favoriteDigits") }],
          },
        ]
      : []),
    {
      // modules/app-shell/ui/frame-tabs.tsx (#279, #444). ⌘/Ctrl+W, ⌘/Ctrl+T, Ctrl+Tab
      // and ⌘/Ctrl+1…9 belong to the browser's own tabs: only in the desktop app.
      title: t("Tabs", "Tabs"),
      items: [
        { label: t("Neuer Tab (Seite suchen)", "New tab (find a page)"), keys: [k("Alt+T"), ...(desktop ? [k("Mod+T")] : [])] },
        { label: t("Tab schließen (nicht angeheftete)", "Close the tab (unless pinned)"), keys: [k("Alt+W"), ...(desktop ? [k("Mod+W")] : []), t("Mittlere Maustaste", "Middle mouse button")] },
        { label: t("Nächster / vorheriger Tab", "Next / previous tab"), keys: [k("Mod+Alt+PageDown"), k("Mod+Alt+PageUp"), ...(desktop ? [formatCombo("Ctrl+Tab", mac), formatCombo("Ctrl+Shift+Tab", mac)] : [])] },
        { label: t("Tab nach rechts / links verschieben", "Move the tab right / left"), keys: [k("Mod+Alt+Shift+PageDown"), k("Mod+Alt+Shift+PageUp"), ...(desktop ? [formatCombo("Ctrl+Shift+PageDown", mac)] : [])] },
        // #991: the numbers on the tabs while the tab chord is held (1 … 8,
        // 9 the last tab; the chord is changeable above).
        ...(desktop && held("tabDigits").length ? [{ label: t("Nummern der Tabs zeigen (9: letzter Tab)", "Show the tabs' numbers (9: last tab)"), keys: held("tabDigits") }] : []),
        { label: t("Zwischen Tabs bewegen (Tab fokussiert)", "Move between tabs (tab focused)"), keys: ["←", "→", "Home", "End"] },
        { label: t("Fokussierten Tab verschieben", "Move the focused tab"), keys: [k("Alt+Shift+ArrowLeft"), k("Alt+Shift+ArrowRight")] },
        { label: t("Fokussierten Tab schließen", "Close the focused tab"), keys: [t("Entf", "Delete||key")] },
        { label: t("Tab-Gruppe ein- / ausklappen (Gruppe fokussiert)", "Collapse / expand a tab group (group focused)"), keys: ["↵", t("Leertaste", "Space")] },
        { label: t("Tab-Gruppe umbenennen (Gruppe fokussiert)", "Rename a tab group (group focused)"), keys: ["F2"] },
        { label: t("Tab-Gruppe verschieben (Gruppe fokussiert)", "Move a tab group (group focused)"), keys: [k("Alt+Shift+ArrowLeft"), k("Alt+Shift+ArrowRight")] },
        { label: t("Menü des fokussierten Tabs oder der Gruppe", "Menu of the focused tab or group"), keys: [k("Shift+F10")] },
      ],
    },
    {
      // A call (modules/calls/shortcuts.ts). ⌘/Ctrl+E stays inline code while
      // writing; a global shortcut set to the same keys wins.
      title: t("Anruf", "Call"),
      items: [
        { label: t("Mikrofon an oder aus", "Microphone on or off"), keys: [k("Mod+D")] },
        { label: t("Kamera an oder aus (nicht beim Schreiben)", "Camera on or off (not while writing)"), keys: [k("Mod+E")] },
        { label: t("Sprechen, solange du stumm bist (halten)", "Talk while muted (hold)"), keys: [t("Leertaste", "Space")] },
        { label: t("Vollbild (in „Groß anzeigen“)", "Full screen (in “Show large”)"), keys: ["F"] },
        { label: t("Zurück neben die Seite", "Back beside the page"), keys: ["Esc"] },
      ],
    },
    {
      title: t("Geteilte Ansicht", "Split view"),
      items: [
        { label: t("Trennlinie verschieben (fokussiert)", "Move the divider (focused)"), keys: ["←", "→"] },
        { label: t("In großen Schritten", "In large steps"), keys: [k("Shift+ArrowLeft"), k("Shift+ArrowRight")] },
        { label: t("Halbe-halbe", "Half and half"), keys: ["↵"] },
      ],
    },
    {
      title: t("Überall", "Everywhere"),
      items: [{ label: t("Dialog oder Menü schließen", "Close a dialog or menu"), keys: ["Esc"] }],
    },
  ];
}

// A digit chord with its digits: "⌥ ⌘ 1–9", "Ctrl + Alt + 1–9".
function chordText(chord: string, mac: boolean) {
  return `${formatChord(chord, mac)}${mac ? " " : " + "}1–9`;
}
// What the search finds a digit row by besides its names: each digit
// ("workspace 3", "favorit 2") and the keys of each of the nine.
function digitSearch(action: DigitAction, map: Keymap, mac: boolean) {
  const digits = "1 2 3 4 5 6 7 8 9";
  const names = [actionLabel(action, inGerman), actionLabel(action, inEnglish), action === "favoriteDigits" ? "favorite favorites Favoriten" : action === "tabDigits" ? "Tabs" : "workspaces Arbeitsbereiche"];
  return {
    label: `${names.join(" ")} ${digits}`,
    keys: chordsFor(map, action, mac).flatMap((chord) => [chordText(chord, mac), ...Array.from({ length: 9 }, (_, i) => formatCombo(`${chord}+${i + 1}`, mac))]),
  };
}

function Keys({ keys }: { keys: string[] }) {
  const t = useT();
  if (!keys.length) return <span className="muted small">{t("keins", "none")}</span>;
  return (
    <>
      {keys.map((key, i) => (
        <span key={`${key}-${i}`}>
          {i > 0 && <span className="shortcut-or [font-size:var(--text-sm)] text-muted-foreground">{t("oder", "or")}</span>}
          <kbd>{key}</kbd>
        </span>
      ))}
    </>
  );
}

export function KeyboardShortcuts({
  open,
  onClose,
  ai,
  overrides = {},
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  ai: boolean;
  // The own shortcuts; without onSave the list is read-only. onSave gets
  // what changed (modules/ui/keymap.ts shortcutChange, #945).
  overrides?: KeymapOverrides;
  onSave?: (change: ShortcutChange) => Promise<void>;
}) {
  const t = useT();
  // The action whose new combination is being recorded.
  const [recording, setRecording] = useState<AnyShortcut | null>(null),
    // The first key of a sequence being recorded ("G", then T, #967).
    [firstStep, setFirstStep] = useState<string | null>(null),
    // Why a key pressed while recording a digit chord does not count.
    [refused, setRefused] = useState(false),
    // A recorded combination (or digit chord) that another action already uses.
    [pending, setPending] = useState<{ action: AnyShortcut; combo: string; others: AnyShortcut[] } | null>(null),
    [saving, setSaving] = useState(false),
    [announce, setAnnounce] = useState(""),
    [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const { mac } = useKeyboardHints();
  const [recordingSeen, setRecordingSeen] = useState(recording);
  if (recordingSeen !== recording) {
    setRecordingSeen(recording);
    setFirstStep(null);
    setRefused(false);
  }
  const [openSeen, setOpenSeen] = useState(open);
  if (openSeen !== open) {
    setOpenSeen(open);
    if (!open) {
      setRecording(null);
      setPending(null);
      setQuery("");
    }
  }
  const map = resolveKeymap(overrides);
  // `next` null: "Alle zurücksetzen" – the whole set goes back to the defaults.
  const save = async (next: KeymapOverrides | null, message: string) => {
    if (!onSave) return;
    setSaving(true);
    try {
      await onSave(next === null ? { bindings: {} } : shortcutChange(overrides, cleanOverrides(next)));
      setAnnounce(message);
    } catch (e) {
      reportError(e);
    } finally {
      setSaving(false);
    }
  };
  // A combination as shown; a digit chord with its digits ("⌥ ⌘ 1–9").
  const shown = (action: AnyShortcut, combo: string) => (isDigitAction(action) ? chordText(combo, mac) : formatCombo(combo, mac));
  const assign = (action: AnyShortcut, combo: string, takeFrom: AnyShortcut[] = []) => {
    const next: KeymapOverrides = { ...overrides, [action]: [combo] };
    for (const other of takeFrom) next[other] = withoutTaken(map, other, isDigitAction(action) ? { chord: combo } : { combo }, mac);
    save(next, t(`${actionLabel(action, t)}: ${shown(action, combo)}`, `${actionLabel(action, t)}: ${shown(action, combo)}`)).catch((error) => {
      throw error;
    });
  };
  // Recording: the next combination pressed (Escape cancels). Runs before
  // the dialog and the app's own shortcuts. A bare letter or digit waits
  // SEQUENCE_TIMEOUT_MS for a second key: then the two are a sequence
  // ("G T", #967), else the letter alone.
  const take = (action: AnyShortcut, combo: string) => {
    setRecording(null);
    // A digit chord: whatever else uses it (with a digit). A combination:
    // other actions on it – a digit chord holding it is no takeover, the
    // own shortcut comes first there (modules/app-shell/workspace-shortcuts.ts) and the
    // conflict is shown.
    const others = isDigitAction(action) ? chordUsers(map, combo, mac, action) : actionsUsing(map, combo, mac, action).filter((a) => !isDigitAction(a));
    if (others.length) setPending({ action, combo, others });
    else assign(action, combo);
  };
  useTimeout(() => {
    if (recording && firstStep) take(recording, firstStep);
  }, recording && firstStep ? SEQUENCE_TIMEOUT_MS : null);
  const key = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      setRecording(null);
      setAnnounce(t("Aufnahme abgebrochen.", "Recording cancelled."));
      return;
    }
    const combo = comboFromEvent(e, mac);
    // Only modifiers so far: wait for the key.
    if (!combo) return;
    const action = recording;
    if (!action) return;
    // A digit chord: modifiers with a digit 1 … 9, at least Ctrl, ⌘ or
    // Alt; the modifiers are kept, the digits stay 1 … 9.
    if (isDigitAction(action)) {
      const held = chordFromEvent(e, mac);
      if (!held?.chord) {
        setRefused(true);
        setAnnounce(refusedText);
        return;
      }
      take(action, held.chord);
      return;
    }
    const first = firstStep;
    if (first) {
      take(action, `${first} ${combo}`);
      return;
    }
    if (needsModifier(combo) && /^[A-Z0-9]$/.test(combo)) {
      setFirstStep(combo);
      return;
    }
    take(action, combo);
  };
  useEventListener(recording ? globalThis.window : null, "keydown", key, true);
  const editable = !!onSave;
  const changed = ALL_SHORTCUTS.some((a) => overrides[a] !== undefined);
  // The search (#204): by name in the UI language, German and English, or
  // by keys – the own combinations included (map). A digit row also by
  // each digit ("workspace 3").
  const searching = query.trim() !== "";
  const actions = ALL_SHORTCUTS.filter((action) => {
    if (!searching || action === recording || action === pending?.action) return true;
    const digits = isDigitAction(action) ? digitSearch(action, map, mac) : null;
    return shortcutMatches(query, {
      labels: [
        actionLabel(action, t),
        actionLabel(action, inGerman),
        actionLabel(action, inEnglish),
        ...(digits ? [digits.label] : []),
        ...(overrides[action] !== undefined ? [t("eigene", "custom")] : []),
      ],
      keys: digits ? digits.keys : map[action].flatMap((c) => [formatCombo(c, mac), c]),
    });
  });
  // How an action's combinations read: a digit chord's with its digits,
  // on the Mac the workspaces' ⌃ ⇧ as well while their default holds.
  const keysOf = (action: AnyShortcut) =>
    isDigitAction(action) ? chordsFor(map, action, mac).map((c) => chordText(c, mac)) : map[action].map((c) => formatCombo(c, mac));
  const refusedText = mac
    ? t("Halte ⌘, ⌥ oder ⌃ (gern mit ⇧) und drücke dazu eine Ziffer von 1 bis 9.", "Hold ⌘, ⌥ or ⌃ (with ⇧ if you like) and press a digit from 1 to 9.")
    : t("Halte Ctrl oder Alt (gern mit Shift) und drücke dazu eine Ziffer von 1 bis 9.", "Hold Ctrl or Alt (with Shift if you like) and press a digit from 1 to 9.");
  const fixedGroups = fixedShortcutGroups(t, ai, mac, map),
    germanGroups = searching ? fixedShortcutGroups(inGerman, ai, mac, map) : fixedGroups,
    englishGroups = searching ? fixedShortcutGroups(inEnglish, ai, mac, map) : fixedGroups;
  const groups = fixedGroups
    .map((group, g) => ({
      ...group,
      items: group.items.filter(
        (item, i) =>
          !searching ||
          shortcutMatches(query, {
            labels: [item.label, germanGroups[g]?.items[i]?.label ?? "", englishGroups[g]?.items[i]?.label ?? ""],
            keys: item.keys,
          }),
      ),
    }))
    .filter((group) => group.items.length > 0);
  const nothing = searching && actions.length === 0 && groups.length === 0;
  return (
    <Modal sheet
      open={open}
      onClose={onClose}
      title={t("Tastenkürzel", "Keyboard shortcuts")}
      className="shortcuts-dialog"
      wide
      onOpenAutoFocus={(e) => {
        // The search field on desktops; on touch screens the close button as
        // before, so the on-screen keyboard does not pop up – unless a
        // hardware keyboard is there (an iPad with ⌘/, #1354).
        if (!hardwareKeyboardUsed() && typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches) return;
        e.preventDefault();
        searchRef.current?.focus();
      }}
      onEscapeKeyDown={(e) => {
        // Escape first empties the search field, the next one closes.
        if (query && document.activeElement === searchRef.current) {
          e.preventDefault();
          setQuery("");
        }
      }}
    >
      <div className="shortcut-search">
        <MagnifyingGlass size={15} aria-hidden="true" />
        <input
          ref={searchRef}
          type="search"
          aria-label={t("Tastenkürzel durchsuchen", "Search keyboard shortcuts")}
          placeholder={t("Aktion oder Tasten suchen …", "Search actions or keys …")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <div className="shortcuts-body relative flex-[1_1_auto] min-h-[0] overflow-x-hidden overflow-y-auto overscroll-contain p-[theme(--spacing-fixed-4)_var(--shortcuts-pad)_var(--shortcuts-pad)] [border-top:theme(--spacing-fixed-1)_solid_var(--border)]">
      {nothing && (
        <p className="muted shortcut-empty text-center" role="status">
          {t("Keine Tastenkürzel gefunden", "No keyboard shortcuts found")}
        </p>
      )}
      <div className="shortcut-groups display-grid gap-fixed-18 mt-fixed-4">
        {(actions.length > 0 || !searching) && (
        <section className="shortcut-group shortcut-group-editable" aria-label={t("Überall", "Everywhere")}>
          <h3>{t("Überall", "Everywhere")}</h3>
          {editable && !searching && (
            <p className="muted small shortcut-intro">
              {t("Mit „Ändern“ legst du eine eigene Kombination fest – sie gilt für dein Konto auf allen Geräten. Zwei Tasten nacheinander (G, dann T) werden zur Tastenfolge. Bei „… 1–9“ änderst du die Tasten, die du zu den Ziffern hältst.", "With “Change” you set a combination of your own – it applies to your account on all devices. Two keys one after the other (G, then T) make a key sequence. For “… 1–9” you change the keys held with the digits.")}
            </p>
          )}
          <dl>
            {actions.map((action) => {
              const conflicts = conflictsOf(map, action, mac);
              const own = overrides[action] !== undefined;
              const isRecording = recording === action;
              return (
                <div key={action} className={`shortcut-row items-center justify-between [font-size:var(--text-md)]${isRecording ? " recording" : ""}${own ? " custom" : ""}`} data-action={action}>
                  <dt>
                    {actionLabel(action, t)}
                    {own && <span className="shortcut-custom [background:var(--blue-light)] text-accent-strong">{t("eigene", "custom")}</span>}
                  </dt>
                  <dd>
                    {isRecording ? (
                      <span className="shortcut-recording text-accent-strong [font-weight:600]" role="status">
                        {isDigitAction(action)
                          ? refused
                            ? refusedText
                            : t("Halte die neuen Tasten und drücke eine Ziffer … (Esc bricht ab)", "Hold the new keys and press a digit … (Esc cancels)")
                          : firstStep
                            ? t(`${formatCombo(firstStep, mac)} … – zweite Taste oder warten (Esc bricht ab)`, `${formatCombo(firstStep, mac)} … – a second key, or wait (Esc cancels)`)
                            : t("Drücke die neue Kombination … (Esc bricht ab)", "Press the new combination … (Esc cancels)")}
                      </span>
                    ) : (
                      <Keys keys={keysOf(action)} />
                    )}
                    {editable && (
                      <span className="shortcut-actions">
                        <button
                          type="button"
                          className="text-button"
                          disabled={saving}
                          aria-label={t(`${actionLabel(action, t)}: Kombination ändern`, `${actionLabel(action, t)}: change the combination`)}
                          onClick={() => {
                            setPending(null);
                            setRecording(isRecording ? null : action);
                          }}
                        >
                          <PencilSimple size={13} />
                          {isRecording ? t("Abbrechen", "Cancel") : t("Ändern", "Change")}
                        </button>
                        {own && (
                          <button
                            type="button"
                            className="icon-button"
                            disabled={saving}
                            aria-label={t(`${actionLabel(action, t)}: zurücksetzen`, `${actionLabel(action, t)}: reset`)}
                            title={t(
                              `Zurück zu ${DEFAULT_KEYMAP[action].map((c) => shown(action, c)).join(" / ") || t("keiner Kombination", "no combination")}`,
                              `Back to ${DEFAULT_KEYMAP[action].map((c) => shown(action, c)).join(" / ") || t("keiner Kombination", "no combination")}`,
                            )}
                            onClick={async () => {
                              const next = { ...overrides };
                              delete next[action];
                              await save(next, t(`${actionLabel(action, t)} zurückgesetzt.`, `${actionLabel(action, t)} reset.`));
                            }}
                          >
                            <ArrowCounterClockwise size={15} />
                          </button>
                        )}
                        {map[action].length > 0 && (
                          <button
                            type="button"
                            className="icon-button"
                            disabled={saving}
                            title={t("Kombination entfernen", "Remove the combination")}
                            aria-label={t(`${actionLabel(action, t)}: Kombination entfernen`, `${actionLabel(action, t)}: remove the combination`)}
                            onClick={async () => { await save({ ...overrides, [action]: [] }, t(`${actionLabel(action, t)}: keine Kombination.`, `${actionLabel(action, t)}: no combination.`)); }}
                          >
                            <X size={15} />
                          </button>
                        )}
                      </span>
                    )}
                  </dd>
                  {(pending?.action === action || (conflicts.length > 0 && !isRecording)) && (
                    <dd className="shortcut-notes">
                    {pending?.action === action && (
                      <span className="shortcut-conflict-prompt" role="alert">
                        <Warning size={14} aria-hidden="true" />
                        {t(
                          `${shown(action, pending.combo)} gehört schon zu „${pending.others.map((o) => actionLabel(o, t)).join("“, „")}“.`,
                          `${shown(action, pending.combo)} already belongs to “${pending.others.map((o) => actionLabel(o, t)).join("”, “")}”.`,
                        )}
                        <button
                          type="button"
                          className="button compact primary"
                          onClick={() => {
                            assign(action, pending.combo, pending.others);
                            setPending(null);
                          }}
                        >
                          {t("Trotzdem verwenden", "Use it anyway")}
                        </button>
                        <button type="button" className="button compact" onClick={() => setPending(null)}>
                          {t("Abbrechen", "Cancel")}
                        </button>
                      </span>
                    )}
                    {conflicts.length > 0 && !isRecording && (
                      <span className="shortcut-conflicts">
                        {conflicts.map((c, i) => (
                          <span key={i} className="shortcut-conflict inline-flex items-center gap-fixed-4">
                            <Warning size={13} aria-hidden="true" />
                            {shown(action, c.combo)}: {conflictText(c, t)}
                          </span>
                        ))}
                      </span>
                    )}
                    </dd>
                  )}
                </div>
              );
            })}
          </dl>
          {editable && changed && !searching && (
            <button
              type="button"
              className="button compact shortcut-reset-all"
              disabled={saving}
              onClick={async () => { await save(null, t("Alle Tastenkürzel zurückgesetzt.", "All keyboard shortcuts reset.")); }}
            >
              <ArrowCounterClockwise size={14} />
              {t("Alle zurücksetzen", "Reset all")}
            </button>
          )}
        </section>
        )}
        {groups.map((group) => (
          <section key={group.title} className="shortcut-group" aria-label={group.title}>
            <h3>
              {group.title} <span className="shortcut-fixed [background:var(--hover)] text-muted-foreground">{t("fest", "fixed")}</span>
            </h3>
            <dl>
              {group.items.map((item) => (
                <div key={item.label} className="shortcut-row items-center justify-between [font-size:var(--text-md)]">
                  <dt>{item.label}</dt>
                  <dd>
                    <Keys keys={item.keys} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      <p className="muted small shortcut-hint">
        {mac
          ? t("Angezeigt für Apple-Tastaturen: ⌘ Befehl, ⌥ Wahl, ⇧ Umschalt, ⌃ Control.", "Shown for Apple keyboards: ⌘ Command, ⌥ Option, ⇧ Shift, ⌃ Control.")
          : t("Auf dem Mac gilt ⌘ statt Ctrl (Strg) und ⌥ statt Alt.", "On a Mac ⌘ applies instead of Ctrl and ⌥ instead of Alt.")}
      </p>
      </div>
    </Modal>
  );
}
