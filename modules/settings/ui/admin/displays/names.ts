// The words for displays and their content in the administration (#1473).
import type { AdminDisplay } from "@/modules/displays/admin";
import type { ItemConfig } from "@/modules/displays/store";
import type { DisplayItemType } from "@/modules/displays/types";

type T = (de: string, en: string) => string;
export const kindNames = (t: T) => ({
  wall: t("Anzeige im Büro", "Office screen"),
  room: t("Im Besprechungsraum", "In a meeting room"),
  door: t("An der Tür", "Next to a door"),
}) satisfies Record<AdminDisplay["kind"], string>;
export const platformNames = (t: T) => ({
  tvos: t("Apple TV", "Apple TV"),
  web: t("Browser", "Browser"),
  ipados: t("iPad", "iPad"),
}) satisfies Record<AdminDisplay["platform"], string>;
export const typeNames = (t: T) => ({
  dashboard: t("Dashboard", "Dashboard"),
  announcements: t("Ankündigungen", "Announcements"),
  calendar: t("Kalender", "Calendar"),
  board: t("Board", "Board"),
  page: t("Dokument", "Document"),
  picture: t("Whiteboard als Bild", "Whiteboard as a picture"),
  roomPlan: t("Raumübersicht", "Room overview"),
  welcome: t("Willkommen", "Welcome"),
  qr: t("QR-Codes", "QR codes"),
}) satisfies Record<DisplayItemType, string>;
export function itemName(item: { type: DisplayItemType; title: string | null; config: ItemConfig | null }, names: Record<DisplayItemType, string>, t: T) {
  if (!item.config) return names[item.type];
  if ("headline" in item.config) return item.config.headline || names[item.type];
  if (!("pageId" in item.config)) return names[item.type];
  return item.title === null ? t(`${names[item.type]} (für dich nicht lesbar)`, `${names[item.type]} (not readable for you)`) : item.title || t("Ohne Titel", "Untitled");
}
// The workspace a new display is suggested for (#1599): where the device was
// before, else the open one, else the first it may be paired in.
export const pairingWorkspace = (workspaces: { id: string }[], open: string | undefined, before?: string) =>
  before ?? (workspaces.some((w) => w.id === open) ? open! : (workspaces[0]?.id ?? ""));
// Whether a room can be used in a workspace (null: a room of all of them).
export const roomOpenTo = (room: { workspaces: string[] | null }, workspaceId: string | undefined) => !!workspaceId && (!room.workspaces || room.workspaces.includes(workspaceId));
// What a display says it shows, besides its items (docs/specs/displays.md §3
// "heartbeat"); null for what this version does not know.
export function showingName(showing: string, t: T): string | null {
  switch (showing) {
    case "room":
      return t("Raumansicht", "room view");
    case "call":
      return t("Anruf", "call");
    case "present":
      return t("Präsentation", "presentation");
    case "share":
      return t("geteilter Bildschirm", "shared screen");
    case "message":
      return t("Nachricht", "message");
    case "welcome":
      return t("Begrüßung", "welcome screen");
    case "starting":
      return t("startet gerade", "starting up");
    case "off":
      return t("schwarzer Bildschirm (Zeitplan)", "black screen (schedule)");
  }
  return null;
}
