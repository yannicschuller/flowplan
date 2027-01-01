// The names of the global shortcuts (lib/keymap.ts), on their own so the
// workspace names them (the apps' key commands, lib/app-shortcuts.ts)
// without the overlay of components/keyboard-shortcuts.tsx, which loads
// when it is first opened.
import type { AnyShortcut } from "@/lib/keymap";

type T = (de: string, en: string) => string;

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
    case "callAccept":
      return t("Eingehenden Anruf annehmen", "Accept an incoming call");
    case "callDecline":
      return t("Eingehenden Anruf ablehnen", "Decline an incoming call");
    // The digit chords (lib/workspace-shortcuts.ts): the chord changes,
    // the digits stay.
    case "workspaceDigits":
      return t("Arbeitsbereich 1–9 öffnen", "Open workspace 1–9");
    case "tabDigits":
      return t("Tab 1–9 (Desktop-App)", "Tab 1–9 (desktop app)");
    case "favoriteDigits":
      return t("Favorit 1–9 öffnen", "Open favourite 1–9");
  }
}
