// The stored displays (#1473, docs/specs/displays.md): rows, their parsing
// and the sweep. A leaf module (the database and the instance settings
// only), so the operations worker can load it without the rest.
import { openRooms } from "@/modules/rooms/store";
import { all, one, run } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { instanceSettings } from "@/modules/instance/instance-settings";
import type { Identity } from "@/modules/shared/types";
import { EMPTY_SCHEDULE, displaySchedule, type DisplaySchedule } from "./schedule";
import type { DisplayItemConfig, DisplayItemType } from "./types";

// The configuration of an item of any type.
export type ItemConfig = DisplayItemConfig[DisplayItemType];

export const DISPLAY_ITEM_TYPES = ["dashboard", "board", "calendar", "announcements", "roomPlan", "welcome", "qr", "page", "picture"] as const satisfies readonly DisplayItemType[];
export const DISPLAY_KINDS = ["room", "door", "wall"] as const;
export type DisplayKind = (typeof DISPLAY_KINDS)[number];
export const DISPLAY_PLATFORMS = ["tvos", "web", "ipados"] as const;
export type DisplayPlatform = (typeof DISPLAY_PLATFORMS)[number];
export const DISPLAY_APPEARANCES = ["dark", "light", "auto"] as const;

// A display's code lives this long; so does the sealed token waiting for
// the display to fetch it.
export const PAIR_MS = 10 * 60_000;
// Without contact this long a display is offline / its token ends.
export const ONLINE_MS = 3 * 60_000;
// A presenter not heard of this long no longer presents (#1479).
export const PRESENTER_MS = 2 * 60_000;
export const DISPLAY_IDLE_MS = 90 * 86_400_000;

// A refusal with the contract's machine-readable code.
export class DisplayError extends HttpError {
  constructor(
    status: number,
    public code: string,
    message: string,
    public retryAfter?: number,
  ) {
    super(status, message);
  }
}
export const displaysOff = () => new DisplayError(403, "displays_off", ct("Displays sind auf dieser Instanz ausgeschaltet.", "Displays are switched off on this instance."));
export const tooMany = (retryAfter: number) =>
  new DisplayError(429, "rate_limited", ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."), retryAfter);

export type DisplayMessage = { id: string; text: string; level: "info" | "urgent"; until: number;
  // The member who sent it to a display of their own (#1516): it goes with
  // their membership, as their content does. The administration's has none.
  by?: string;
};
export type DisplayRow = {
  id: string;
  workspace_id: string | null;
  room_id: string | null;
  name: string;
  kind: DisplayKind;
  platform: DisplayPlatform;
  model: string;
  app_version: string;
  os_version: string;
  device_id: string;
  device_lang: string;
  lang: string | null;
  zone: string;
  appearance: (typeof DISPLAY_APPEARANCES)[number];
  rotate_seconds: number;
  schedule: string;
  message: string | null;
  token_hash: string | null;
  created_by: string | null;
  created_at: number;
  paired_at: number;
  first_used_at: number | null;
  last_seen_at: number | null;
  showing: string;
  error: string;
  uptime: number | null;
  // 1: laptops may share their screen to it (modules/displays/share.ts).
  screen_share: number;
  // Opened for presenting by an administrator (#1479).
  present: number;
  // 0: a room display that takes no meetings sent to it (#1518).
  receive_calls: number;
};
export type DisplayItem = { id: string; displayId: string; slot: string; type: DisplayItemType; config: ItemConfig; seconds: number | null; sharedBy: string | null };

export const displaysOn = async () => (await instanceSettings()).displays;
// Members pair displays of their own (#1516), only while displays are on.
export const memberDisplaysOn = async () => {
  const settings = await instanceSettings();
  return settings.displays && settings.memberDisplays;
};
// The displays a person (the parameter) manages as their own: in no room, next
// to no door. One the administration put into a room is the administration's.
export const OWN = "created_by=? AND kind='wall' AND room_id IS NULL";
// Whether Settings → Offline & devices has the person's own displays: they
// may pair some, or have one left to remove.
export const ownDisplays = async (user: Identity) =>
  !user.apiScope &&
  !user.demo &&
  (((await memberDisplaysOn()) && !!(await one("SELECT 1 FROM members m WHERE m.user_id=? AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=m.user_id) LIMIT 1", user.id))) ||
    !!(await one(`SELECT 1 FROM displays WHERE ${OWN} LIMIT 1`, user.id)));

// The displays a person (an SQL expression) may present on: opened by an
// administrator (#1479), or their own (#1516). Its first parameter is
// ownPresenting(): only while members may have displays of their own.
export const presentable = (person: string) => `(d.present=1 OR (1=? AND d.created_by=${person} AND d.kind='wall' AND d.room_id IS NULL))`;
export const ownPresenting = async () => ((await memberDisplaysOn()) ? 1 : 0);
// Whether a workspace has a display this member may present on.
export const presentDisplays = async (user: Identity, workspaceId: string) =>
  (await displaysOn()) && !user.apiScope && !user.demo && !!(await one(`SELECT 1 FROM displays d WHERE d.workspace_id=? AND ${presentable("?")} AND d.token_hash IS NOT NULL AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=d.workspace_id AND g.user_id=?) LIMIT 1`, workspaceId, await ownPresenting(), user.id, user.id));

// Whether calls offer "Send to a display" (#1518): some display could take one.
export const sendDisplays = async () => (await displaysOn()) && !!(await one("SELECT 1 FROM displays WHERE token_hash IS NOT NULL AND ((kind='room' AND room_id IS NOT NULL AND receive_calls=1) OR (kind='wall' AND room_id IS NULL AND created_by IS NOT NULL)) LIMIT 1"));

// A display's room counts only while it is open to the display's workspace.
export async function withOpenRoom<T extends DisplayRow | undefined>(row: T): Promise<T> {
  return row?.room_id && !(await openRooms([row.room_id], row.workspace_id)).length ? { ...row, room_id: null } : row;
}
export const displayRow = async (id: string) => await withOpenRoom(await one<DisplayRow>("SELECT * FROM displays WHERE id=?", id));

export function scheduleOf(row: Pick<DisplayRow, "schedule">): DisplaySchedule {
  try {
    return displaySchedule.parse(JSON.parse(row.schedule));
  } catch {
    return EMPTY_SCHEDULE;
  }
}
// The message still to be shown.
export function messageOf(row: Pick<DisplayRow, "message">, now: number): DisplayMessage | null {
  if (!row.message) return null;
  try {
    const message = JSON.parse(row.message) as DisplayMessage;
    return message.until > now ? message : null;
  } catch {
    return null;
  }
}
type ItemRow = { id: string; display_id: string; slot: string; type: DisplayItemType; config: string; seconds: number | null; shared_by: string | null };
export async function displayItems(displayId: string): Promise<DisplayItem[]> {
  const rows = await all<ItemRow>("SELECT id,display_id,slot,type,config,seconds,shared_by FROM display_items WHERE display_id=? ORDER BY position,id", displayId);
  return rows.flatMap((r) => {
    if (!(DISPLAY_ITEM_TYPES as readonly string[]).includes(r.type)) return [];
    try {
      return [{ id: r.id, displayId: r.display_id, slot: r.slot, type: r.type, config: JSON.parse(r.config) as ItemConfig, seconds: r.seconds === null ? null : Number(r.seconds), sharedBy: r.shared_by }];
    } catch {
      return [];
    }
  });
}
// The token ends (removed, signed out, 90 days without contact); the entry
// with its playlist stays, so a screen can be paired with it again.
export async function endDisplayToken(id: string) {
  await run("UPDATE displays SET token_hash=NULL WHERE id=?", id);
  await run("DELETE FROM display_pairs WHERE display_id=?", id);
  await run("DELETE FROM display_presentations WHERE display_id=?", id);
}

// Codes past their ten minutes with their sealed tokens, and the tokens of
// displays not seen for 90 days (the operations worker, every ten minutes).
export async function sweepDisplays(now = Date.now()) {
  await run("DELETE FROM display_pairs WHERE expires_at<=?", now);
  await run("DELETE FROM display_presentations WHERE seen_at<=?", now - PRESENTER_MS);
  await run("UPDATE displays SET token_hash=NULL WHERE token_hash IS NOT NULL AND COALESCE(last_seen_at,paired_at)<?", now - DISPLAY_IDLE_MS);
}
