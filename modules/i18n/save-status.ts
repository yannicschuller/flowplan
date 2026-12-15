// Saving states of documents, records and boards travel through the app as
// keys and are put into words only where they are shown, in the reader's
// language (modules/i18n/ui/i18n.tsx useStatusLabel).
import type { z } from "zod";
export const SAVE_STATUSES = [
  "loading",
  "saved",
  "saving",
  "syncing",
  "unsaved",
  "saved-offline",
  "offline",
  "failed",
  "retrying",
  "reloading",
  "transcribing",
  "uploading",
  "importing",
  "changes-saved",
  // The device refuses to store the document (no room, #370): the changes
  // live only in the open window until they are sent.
  "not-kept",
] as const;
export type SaveStatus = (typeof SAVE_STATUSES)[number];
export const isSaveStatus = (value: z.JSONType | undefined): value is SaveStatus =>
  SAVE_STATUSES.some((entry) => entry === value);

type T = (de: string, en: string) => string;
export function saveStatusLabel(status: SaveStatus, t: T): string {
  switch (status) {
    case "loading":
      return t("Laden …", "Loading …");
    case "saved":
      return t("Gespeichert", "Saved");
    case "saving":
      return t("Speichern …", "Saving …");
    case "syncing":
      return t("Synchronisieren …", "Syncing …");
    case "unsaved":
      return t("Ungespeicherte Änderungen", "Unsaved changes");
    case "saved-offline":
      return t("Offline gespeichert", "Saved offline");
    case "offline":
      return t("Offline", "Offline");
    case "failed":
      return t("Speichern fehlgeschlagen", "Saving failed");
    case "retrying":
      return t("Verbindung unterbrochen – wird wiederholt …", "Connection lost – retrying …");
    case "reloading":
      return t("Neue Dokumentversion wird geladen …", "Loading the new document version …");
    case "transcribing":
      return t("Sprachnotiz wird in Text umgewandelt …", "Turning the voice note into text …");
    case "uploading":
      return t("Bild wird hochgeladen …", "Uploading image …");
    case "importing":
      return t("Zeichnung wird importiert …", "Importing drawing …");
    case "changes-saved":
      return t("Änderungen gespeichert", "Changes saved");
    case "not-kept":
      return t("Nur in diesem Fenster – auf dem Gerät ist kein Platz", "Only in this window – no room on the device");
  }
}

// Older callers still report the German words; they map to the keys so the
// label is translated all the same.
const legacyWords = {
  "Laden …": "loading",
  Gespeichert: "saved",
  "Speichern …": "saving",
  "Synchronisieren …": "syncing",
  "Änderungen …": "unsaved",
  "Offline gespeichert": "saved-offline",
  Offline: "offline",
  "Speichern fehlgeschlagen": "failed",
  "Verbindung unterbrochen – wird wiederholt …": "retrying",
  "Neue Dokumentversion wird geladen …": "reloading",
  "Sprachnotiz wird in Text umgewandelt …": "transcribing",
  "Bild wird hochgeladen …": "uploading",
  "Zeichnung wird importiert …": "importing",
  "Änderungen gespeichert": "changes-saved",
} satisfies Record<string, SaveStatus>;
const isLegacyWord = (value: string): value is keyof typeof legacyWords => Object.hasOwn(legacyWords, value);
export function saveStatusOf(value: string): SaveStatus | null {
  if (isSaveStatus(value)) return value;
  return isLegacyWord(value) ? legacyWords[value] : null;
}
