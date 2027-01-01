"use client";
// The keyboard shortcuts of the app as one overlay: opened with "?" (outside
// of inputs), ⌘/Ctrl + /, the command "Tastenkürzel", the "?" in the
// sidebar tools and the link in Settings → Konto. The global shortcuts can
// be changed here ("Ändern" records a new combination); they are stored per
// person (command shortcuts.save) and applied by lib/keymap.ts, as is the
// switch "Kürzel aus einer Taste". Shortcuts of
// the page tree, the editor, presentations and the split view are fixed and
// listed for reference.
import { useEffect, useRef, useState } from "react";
import { ArrowCounterClockwise, MagnifyingGlass, PencilSimple, Warning, X } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { SwitchRow } from "./settings-ui";
import { Modal, reportError } from "./ui";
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
  isMacPlatform,
  isSingleKey,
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
} from "@/lib/keymap";
import { shortcutMatches } from "@/lib/shortcut-search";
import { desktopApp } from "@/lib/native-app";
import { hardwareKeyboardUsed } from "@/lib/keyboard-hints";
import { actionLabel } from "./shortcut-labels";

export { actionLabel };

type T = (de: string, en: string) => string;
// The German and English names as well, for the search (#204).
const inGerman: T = (de) => de;
const inEnglish: T = (_de, en) => en;
const singleKeysLabel = (t: T) => t("Kürzel aus einer Taste", "Single-key shortcuts");

// i18n-table: 1 – [German, English] pairs
const editorLabels: Record<string, [string, string]> = {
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
function conflictText(conflict: Conflict, t: T) {
  if (conflict.kind === "action")
    return t(`Auch belegt durch „${actionLabel(conflict.with, t)}“.`, `Also used by “${actionLabel(conflict.with, t)}”.`);
  if (conflict.kind === "editor") {
    const label = editorLabels[conflict.with];
    const name = label ? t(label[0], label[1]) : "";
    return name
      ? t(`Im Editor schon belegt („${name}“) – dort gilt beides.`, `Already used in the editor (“${name}”) – both apply there.`)
      : t("Im Editor schon belegt – dort gilt beides.", "Already used in the editor – both apply there.");
  }
  return t("Der Browser behält diese Kombination meist für sich.", "The browser usually keeps this combination for itself.");
}

export type ShortcutGroup = { title: string; items: { label: string; keys: string[] }[] };

// The fixed shortcuts (not changeable), for this overview. `singleKeys`
// false ("Kürzel aus einer Taste" is off): without the keys that do nothing
// then, and without what had no other.
export function fixedShortcutGroups(t: T, ai: boolean, mac: boolean, map: Keymap = DEFAULT_KEYMAP, singleKeys = true): ShortcutGroup[] {
  const k = (combo: string) => formatCombo(combo, mac);
  // Letters, digits and punctuation alone (lib/keymap.ts singleKeyOff).
  const single = (...keys: string[]) => (singleKeys ? keys : []);
  const desktop = !!desktopApp();
  // Holding a digit chord shows the numbers (#991): "Hold ⌥ ⌘".
  const held = (action: DigitAction) =>
    chordsFor(map, action, mac).map((chord) => t(`${formatChord(chord, mac)} halten`, `Hold ${formatChord(chord, mac)}`));
  const groups: ShortcutGroup[] = [
    {
      // The destination search of quick capture (the desktop app's window)
      // and of "Aufgabe hinzufügen …" in My tasks (#1023,
      // lib/capture-target-keys.ts); next to the "Schnell erfassen" shortcut above.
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
        { label: t("Seite nach oben oder unten verschieben", "Move the page up or down"), keys: [k("Alt+ArrowUp"), k("Alt+ArrowDown")] },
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
        { label: t("Textmenü öffnen, bei ausgewählten Tabellenzellen deren Menü", "Open the text menu, with table cells selected their menu"), keys: [k("Alt+F10")] },
        { label: t("Block auswählen, dann sein Menü öffnen (in einer Tabelle auch für Zeile und Spalte)", "Select the block, then open its menu (in a table also for the row and the column)"), keys: ["Esc", singleKeys ? "/" : k("Mod+/")] },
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
        // Tab alone indents (WCAG 2.1.2: the way out is told).
        { label: t("Den Text verlassen", "Leave the text"), keys: ["Esc, Esc, Tab"] },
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
      // components/my-tasks.tsx: the search (#865), the selection (#971)
      // and bringing back what was ticked off (#1026) – not while typing.
      title: t("Meine Aufgaben", "My tasks"),
      items: [
        { label: t("Suchen", "Search"), keys: single("/") },
        { label: t("Aufgaben auswählen / einen Bereich auswählen", "Select tasks / select a range"), keys: [mac ? t("⌘ + Klick", "⌘ + click") : t("Ctrl + Klick", "Ctrl + click"), mac ? t("⇧ + Klick", "⇧ + click") : t("Shift + Klick", "Shift + click")] },
        { label: t("Suche leeren oder Auswahl aufheben", "Clear the search or the selection"), keys: ["Esc"] },
        { label: t("Zuletzt abgehakte Aufgabe zurückholen (nochmal: die davor)", "Bring back the task ticked off last (again: the one before)"), keys: [k("Mod+Z")] },
      ],
    },
    {
      // The mail client (components/mail/mail-view.tsx, docs/specs/mail.md):
      // single keys while no field has the focus.
      title: t("Mail", "Mail"),
      items: [
        { label: t("Nächste / vorige Mail", "Next / previous mail"), keys: single("J", "K") },
        { label: t("Antworten / allen antworten / weiterleiten", "Reply / reply all / forward"), keys: single("R", "A", "F") },
        { label: t("Archivieren", "Archive"), keys: single("E") },
        { label: t("Löschen", "Delete"), keys: [...single("#"), mac ? k("Backspace") : t("Entf", "Delete||key")] },
        { label: t("Markieren / als ungelesen markieren", "Flag / mark as unread"), keys: single("S", "U") },
        { label: t("Mails auswählen / einen Bereich auswählen", "Select mails / select a range"), keys: single("X", k("Shift+X")) },
        { label: t("Offenen Entwurf bearbeiten", "Edit the open draft"), keys: ["↵"] },
        { label: t("Neue Mail / suchen", "New mail / search"), keys: single("C", "/") },
        { label: t("Mail senden", "Send the mail"), keys: [k("Mod+Enter")] },
        { label: t("Mail schließen", "Close the mail"), keys: ["Esc"] },
      ],
    },
    {
      // A flashcard session (components/study/focus-core.tsx).
      title: t("Lernkarten", "Flashcards"),
      items: [
        { label: t("Antwort zeigen; aufgedeckt: Gut oder der Vorschlag", "Show the answer; revealed: Good or the suggestion"), keys: [t("Leertaste", "Space||key"), "↵"] },
        { label: t("Nochmal / Schwer / Gut / Leicht", "Again / Hard / Good / Easy"), keys: single("1", "2", "3", "4") },
        { label: t("Multiple Choice: Antwort wählen", "Multiple choice: pick an answer"), keys: single("A", "…", "E") },
        { label: t("Hinweis zeigen", "Show the hint"), keys: single("H") },
        { label: t("Letzte Wertung oder Kartenaktion rückgängig", "Undo the last rating or card action"), keys: [...single("Z"), k("Mod+Z")] },
        { label: t("Notizzettel über der Karte zeigen oder schließen", "Show or close the scratchpad over the card"), keys: single("S") },
        { label: t("Karte bis morgen zurückstellen / aussetzen", "Bury the card until tomorrow / suspend it"), keys: single("-", "@") },
        { label: t("Karte mit Farbe 1–4 markieren (nochmal: Markierung entfernen)", "Flag the card with colour 1–4 (again: remove the flag)"), keys: [k("Mod+1"), "…", k("Mod+4")] },
        { label: t("Karteninfo / Eintrag bearbeiten", "Card info / edit the record"), keys: single("I", "E") },
        { label: t("Sitzung beenden", "End the session"), keys: ["Esc"] },
      ],
    },
    {
      title: t("Präsentation", "Presentation"),
      items: [
        { label: t("Nächste Folie", "Next slide"), keys: ["→", "↓", t("Leertaste", "Space||key"), "↵", "Page Down"] },
        { label: t("Vorherige Folie", "Previous slide"), keys: ["←", "↑", k("Backspace"), "Page Up"] },
        { label: t("Erste / letzte Folie", "First / last slide"), keys: ["Home", "End"] },
        { label: t("Präsentation beenden", "End the presentation"), keys: ["Esc"] },
      ],
    },
    {
      // The canvas of workflow pages (components/workflow/canvas.tsx).
      title: t("Workflow-Fläche", "Workflow canvas"),
      items: [
        { label: t("Zwischen Knoten bewegen", "Move between nodes"), keys: ["Tab", k("Shift+Tab")] },
        { label: t("Einstellungen des Knotens öffnen", "Open the node's settings"), keys: ["↵"] },
        { label: t("Knoten verschieben (Umschalt: weiter)", "Move the node (Shift: further)"), keys: ["←", "→", "↑", "↓"] },
        { label: t("Knoten dahinter anfügen / verbinden", "Append a node / connect"), keys: single("A", "C") },
        { label: t("Knoten duplizieren / löschen", "Duplicate / delete the node"), keys: [k("Mod+D"), t("Entf", "Delete||key")] },
        { label: t("Liste / Ansicht einpassen", "List / fit the view"), keys: single("L", "F") },
        { label: t("Rückgängig / Wiederholen", "Undo / redo"), keys: [k("Mod+Z"), k("Mod+Y")] },
      ],
    },
    {
      // The table view of a database (components/table-cell-keys.ts and
      // rowKeyDown in components/database-view.tsx, #2033) and the handle of
      // its records (handleKey there).
      title: t("Tabelle einer Datenbank", "Database table"),
      items: [
        { label: t("Zwischen Zellen bewegen", "Move between cells"), keys: ["↑", "↓", "←", "→"] },
        { label: t("Anfang / Ende der Zeile", "Start / end of the row"), keys: ["Home", "End"] },
        { label: t("Erster / letzter Eintrag", "First / last record"), keys: [k("Mod+Home"), k("Mod+End")] },
        { label: t("Zelle bearbeiten, im Titel den Eintrag öffnen", "Edit the cell, in the title open the record"), keys: ["↵", "F2"] },
        { label: t("Checkbox abhaken", "Tick a checkbox"), keys: [t("Leertaste", "Space||key")] },
        { label: t("Bearbeitung abbrechen", "Cancel editing"), keys: ["Esc"] },
        { label: t("Eintrag anheben und mit den Pfeiltasten verschieben (Griff fokussiert)", "Lift the record and move it with the arrow keys (handle focused)"), keys: [t("Leertaste", "Space||key")] },
        { label: t("Eintrag eine Stelle nach oben / unten (Griff fokussiert)", "Move the record up / down by one (handle focused)"), keys: [k("Alt+ArrowUp"), k("Alt+ArrowDown")] },
      ],
    },
    {
      // An open record of a database (#1200, components/record-pager.tsx):
      // not while typing in a field or the editor.
      title: t("Geöffneter Eintrag einer Datenbank", "Open database record"),
      items: [
        { label: t("Vorheriger / nächster Eintrag der Ansicht", "Previous / next record of the view"), keys: [k("Alt+ArrowUp"), k("Alt+ArrowDown"), ...single("K", "J")] },
        { label: t("Seitenleiste daneben: vorheriger / nächster Eintrag", "Side peek beside the view: previous / next record"), keys: ["↑", "↓"] },
        { label: t("Eintrag schließen", "Close the record"), keys: ["Esc"] },
      ],
    },
    {
      // The timeline view of a database while it has the focus
      // (components/timeline-frame.tsx, #390).
      title: t("Timeline", "Timeline"),
      items: [
        { label: t("Zu heute springen", "Jump to today"), keys: single("T") },
        { label: t("Alles einpassen", "Fit everything"), keys: single("F") },
        { label: t("Vergrößern / verkleinern", "Zoom in / out"), keys: single("+", "−") },
        { label: t("Zoomen um den Mauszeiger", "Zoom around the pointer"), keys: [mac ? t("⌘ + Mausrad", "⌘ + mouse wheel") : t("Ctrl + Mausrad", "Ctrl + mouse wheel"), t("Zwei Finger", "Two fingers")] },
        { label: t("Eintrag um einen Tag verschieben (Umschalt: Ende, Strg: Beginn)", "Move the record by a day (Shift: end, Ctrl: start)"), keys: [k("Alt+ArrowLeft"), k("Alt+ArrowRight")] },
      ],
    },
    {
      // The workspaces in the person's own order (#991, lib/workspace-
      // shortcuts.ts); their digit chord is changeable above.
      title: t("Arbeitsbereiche", "Workspaces"),
      items: [
        ...(held("workspaceDigits").length ? [{ label: t("Nummern der Arbeitsbereiche zeigen", "Show the workspaces' numbers"), keys: held("workspaceDigits") }] : []),
        { label: t("Arbeitsbereich im Menü verschieben (fokussiert)", "Move a workspace in the menu (focused)"), keys: [k("Alt+ArrowUp"), k("Alt+ArrowDown")] },
      ],
    },
    {
      // The sidebar's tabs (#1082, lib/sidebar-tabs.ts): the 1st … 3rd tab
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
      // components/frame-tabs.tsx (#279, #444). ⌘/Ctrl+W, ⌘/Ctrl+T, Ctrl+Tab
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
        { label: t("Tab-Gruppe ein- / ausklappen (Gruppe fokussiert)", "Collapse / expand a tab group (group focused)"), keys: ["↵", t("Leertaste", "Space||key")] },
        { label: t("Tab-Gruppe umbenennen (Gruppe fokussiert)", "Rename a tab group (group focused)"), keys: ["F2"] },
        { label: t("Tab-Gruppe verschieben (Gruppe fokussiert)", "Move a tab group (group focused)"), keys: [k("Alt+Shift+ArrowLeft"), k("Alt+Shift+ArrowRight")] },
        { label: t("Menü des fokussierten Tabs oder der Gruppe", "Menu of the focused tab or group"), keys: [k("Shift+F10")] },
      ],
    },
    {
      // A call (lib/calls/shortcuts.ts). ⌘/Ctrl+E stays inline code while
      // writing; a global shortcut set to the same keys wins.
      title: t("Anruf", "Call"),
      items: [
        { label: t("Mikrofon an oder aus", "Microphone on or off"), keys: [k("Mod+D")] },
        { label: t("Kamera an oder aus (nicht beim Schreiben)", "Camera on or off (not while writing)"), keys: [k("Mod+E")] },
        { label: t("Sprechen, solange du stumm bist (halten)", "Talk while muted (hold)"), keys: [t("Leertaste", "Space||key")] },
        { label: t("Vollbild (in „Groß anzeigen“)", "Full screen (in “Show large”)"), keys: single("F") },
        { label: t("Zurück neben die Seite", "Back beside the page"), keys: ["Esc"] },
        { label: t("Anruf ablehnen (Fokus in der Karte des Anrufs)", "Decline a call (focus in the call's card)"), keys: ["Esc"] },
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
  return groups.map((group) => ({ ...group, items: group.items.filter((item) => item.keys.length) })).filter((group) => group.items.length);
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

// `off`: it has a combination, one that is switched off.
function Keys({ keys, off = false }: { keys: string[]; off?: boolean }) {
  const t = useT();
  if (!keys.length) return <span className="muted small">{off ? t("ausgeschaltet", "switched off") : t("keins", "none")}</span>;
  return (
    <>
      {keys.map((key, i) => (
        <span key={`${key}-${i}`}>
          {i > 0 && <span className="shortcut-or">{t("oder", "or")}</span>}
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
  singleKeys = true,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  ai: boolean;
  // The own shortcuts; without onSave the list is read-only. onSave gets
  // what changed (lib/keymap.ts shortcutChange, #945).
  overrides?: KeymapOverrides;
  singleKeys?: boolean;
  onSave?: (change: ShortcutChange) => Promise<void>;
}) {
  const t = useT();
  const [mac, setMac] = useState(false),
    // The action whose new combination is being recorded.
    [recording, setRecording] = useState<AnyShortcut | null>(null),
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
  const recordRef = useRef(recording);
  recordRef.current = recording;
  useEffect(() => setMac(isMacPlatform()), []);
  useEffect(() => {
    setFirstStep(null);
    setRefused(false);
  }, [recording]);
  useEffect(() => {
    if (!open) {
      setRecording(null);
      setPending(null);
      setQuery("");
    }
  }, [open]);
  const map = resolveKeymap(overrides);
  // `next` null: "Alle zurücksetzen" – the whole set goes back to the defaults.
  const save = (next: KeymapOverrides | null, message: string) => send(next === null ? { bindings: {} } : shortcutChange(overrides, cleanOverrides(next)), message);
  const send = async (change: ShortcutChange, message = "") => {
    if (!onSave) return;
    setSaving(true);
    try {
      await onSave(change);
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
    void save(next, t(`${actionLabel(action, t)}: ${shown(action, combo)}`, `${actionLabel(action, t)}: ${shown(action, combo)}`));
  };
  // Recording: the next combination pressed (Escape cancels). Runs before
  // the dialog and the app's own shortcuts. A bare letter or digit waits
  // SEQUENCE_TIMEOUT_MS for a second key: then the two are a sequence
  // ("G T", #967), else the letter alone.
  const firstRef = useRef<string | null>(null);
  firstRef.current = firstStep;
  const take = (action: AnyShortcut, combo: string) => {
    setRecording(null);
    // A digit chord: whatever else uses it (with a digit). A combination:
    // other actions on it – a digit chord holding it is no takeover, the
    // own shortcut comes first there (lib/workspace-shortcuts.ts) and the
    // conflict is shown.
    const others = isDigitAction(action) ? chordUsers(map, combo, mac, action) : actionsUsing(map, combo, mac, action).filter((a) => !isDigitAction(a));
    if (others.length) setPending({ action, combo, others });
    else assign(action, combo);
  };
  useEffect(() => {
    if (!recording || !firstStep) return;
    const timer = setTimeout(() => take(recording, firstStep), SEQUENCE_TIMEOUT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, firstStep]);
  useEffect(() => {
    if (!recording) return;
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
      const action = recordRef.current;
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
      const first = firstRef.current;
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
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, mac, overrides]);
  const editable = !!onSave;
  // An action's combinations without the single keys that are switched off.
  const works = (action: AnyShortcut) => (singleKeys ? map[action] : map[action].filter((c) => isDigitAction(action) || !isSingleKey(c)));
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
      keys: digits ? digits.keys : works(action).flatMap((c) => [formatCombo(c, mac), c]),
    });
  });
  // How an action's combinations read: a digit chord's with its digits,
  // on the Mac the workspaces' ⌃ ⇧ as well while their default holds.
  const keysOf = (action: AnyShortcut) =>
    isDigitAction(action) ? chordsFor(map, action, mac).map((c) => chordText(c, mac)) : works(action).map((c) => formatCombo(c, mac));
  const refusedText = mac
    ? t("Halte ⌘, ⌥ oder ⌃ (gern mit ⇧) und drücke dazu eine Ziffer von 1 bis 9.", "Hold ⌘, ⌥ or ⌃ (with ⇧ if you like) and press a digit from 1 to 9.")
    : t("Halte Ctrl oder Alt (gern mit Shift) und drücke dazu eine Ziffer von 1 bis 9.", "Hold Ctrl or Alt (with Shift if you like) and press a digit from 1 to 9.");
  const fixedGroups = fixedShortcutGroups(t, ai, mac, map, singleKeys),
    germanGroups = searching ? fixedShortcutGroups(inGerman, ai, mac, map, singleKeys) : fixedGroups,
    englishGroups = searching ? fixedShortcutGroups(inEnglish, ai, mac, map, singleKeys) : fixedGroups;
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
  const showSingle = editable && (!searching || shortcutMatches(query, { labels: [t, inGerman, inEnglish].map(singleKeysLabel), keys: [] }));
  const nothing = searching && actions.length === 0 && groups.length === 0 && !showSingle;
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
      <div className="shortcuts-body">
      {nothing && (
        <p className="muted shortcut-empty" role="status">
          {t("Keine Tastenkürzel gefunden", "No keyboard shortcuts found")}
        </p>
      )}
      <div className="shortcut-groups">
        {(actions.length > 0 || showSingle || !searching) && (
        <section className="shortcut-group shortcut-group-editable">
          <h3>{t("Überall", "Everywhere")}</h3>
          {editable && !searching && (
            <p className="muted small shortcut-intro">
              {t("Mit „Ändern“ legst du eine eigene Kombination fest – sie gilt für dein Konto auf allen Geräten. Zwei Tasten nacheinander (G, dann T) werden zur Tastenfolge. Bei „… 1–9“ änderst du die Tasten, die du zu den Ziffern hältst.", "With “Change” you set a combination of your own – it applies to your account on all devices. Two keys one after the other (G, then T) make a key sequence. For “… 1–9” you change the keys held with the digits.")}
            </p>
          )}
          {showSingle && (
            <SwitchRow
              label={singleKeysLabel(t)}
              description={t("Ausgeschaltet lösen Buchstaben, Ziffern und Satzzeichen allein nichts mehr aus, etwa E in der Mail oder G, dann T. Hilfreich bei Spracheingabe.", "When off, letters, digits and punctuation on their own no longer trigger anything, such as E in Mail or G, then T. Helpful with speech input.")}
              checked={singleKeys}
              onChange={(on) => void (saving || send({ singleKeys: on }))}
            />
          )}
          <dl>
            {actions.map((action) => {
              const conflicts = conflictsOf(map, action, mac);
              const own = overrides[action] !== undefined;
              const isRecording = recording === action;
              return (
                <div key={action} className={`shortcut-row${isRecording ? " recording" : ""}${own ? " custom" : ""}`} data-action={action}>
                  <dt>
                    {actionLabel(action, t)}
                    {own && <span className="shortcut-custom">{t("eigene", "custom")}</span>}
                  </dt>
                  <dd>
                    {isRecording ? (
                      <span className="shortcut-recording" role="status">
                        {isDigitAction(action)
                          ? refused
                            ? refusedText
                            : t("Halte die neuen Tasten und drücke eine Ziffer … (Esc bricht ab)", "Hold the new keys and press a digit … (Esc cancels)")
                          : firstStep
                            ? t(`${formatCombo(firstStep, mac)} … – zweite Taste oder warten (Esc bricht ab)`, `${formatCombo(firstStep, mac)} … – a second key, or wait (Esc cancels)`)
                            : t("Drücke die neue Kombination … (Esc bricht ab)", "Press the new combination … (Esc cancels)")}
                      </span>
                    ) : (
                      <Keys keys={keysOf(action)} off={map[action].length > 0} />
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
                            onClick={() => {
                              const next = { ...overrides };
                              delete next[action];
                              void save(next, t(`${actionLabel(action, t)} zurückgesetzt.`, `${actionLabel(action, t)} reset.`));
                            }}
                          >
                            <ArrowCounterClockwise size={15} />
                          </button>
                        )}
                        {map[action].length === 0 ? (
                          <span className="icon-button shortcut-no-remove" aria-hidden="true"><X size={15} /></span>
                        ) : (
                          <button
                            type="button"
                            className="icon-button"
                            disabled={saving}
                            title={t("Kombination entfernen", "Remove the combination")}
                            aria-label={t(`${actionLabel(action, t)}: Kombination entfernen`, `${actionLabel(action, t)}: remove the combination`)}
                            onClick={() => void save({ ...overrides, [action]: [] }, t(`${actionLabel(action, t)}: keine Kombination.`, `${actionLabel(action, t)}: no combination.`))}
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
                          <span key={i} className="shortcut-conflict">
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
              onClick={() => void save(null, t("Alle Tastenkürzel zurückgesetzt.", "All keyboard shortcuts reset."))}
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
              {group.title} <span className="shortcut-fixed">{t("fest", "fixed")}</span>
            </h3>
            <dl>
              {group.items.map((item) => (
                <div key={item.label} className="shortcut-row">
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
