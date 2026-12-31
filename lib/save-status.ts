// Saving states of documents, records and boards travel through the app as
// keys and are put into words only where they are shown, in the reader's
// language (components/i18n.tsx useStatusLabel).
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
export const isSaveStatus = (value: unknown): value is SaveStatus =>
  typeof value === "string" && (SAVE_STATUSES as readonly string[]).includes(value);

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
      return t("Nicht gespeichert", "Not saved");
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

// What a screen reader hears once the device is offline (#1990,
// components/offline-status.tsx): one message that says whether the last
// change reached the server. `status`: the save state of the open document,
// null where the top bar knows of none (a list, a database, a record over
// the page). `waiting`: pages whose changes are only on this device.
export function offlineMessage(status: string | null, waiting: number, t: T): string {
  const key = status === null ? null : saveStatusOf(status);
  if (key === "not-kept") return t("Offline – Änderungen nur in diesem Fenster, auf dem Gerät ist kein Platz", "Offline – changes only in this window, no room on the device");
  if (key === "failed") return t("Offline – die letzte Änderung ist nicht gespeichert", "Offline – the last change is not saved");
  if (key === "saved-offline" || waiting > 0) return t("Offline – Änderungen bleiben auf diesem Gerät", "Offline – changes are kept on this device");
  if (key === "saved" || key === "changes-saved") return t("Offline – diese Seite ist gespeichert", "Offline – this page is saved");
  if (key === "unsaved" || key === "saving" || key === "retrying") return t("Offline – die letzten Änderungen sind noch nicht gesendet", "Offline – the last changes are not sent yet");
  return t("Offline", "Offline");
}

// Older callers still report the German words; they map to the keys so the
// label is translated all the same.
const legacyWords: Record<string, SaveStatus> = {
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
};
export function saveStatusOf(value: string): SaveStatus | null {
  return isSaveStatus(value) ? value : legacyWords[value] || null;
}
