// Settings → Instance → Displays (#1473): pairing, the list, what each
// display shows and when, messages, identify, reload, remove. Instance
// administrators in the browser only (requireOpsAdmin; API tokens never).
//
// - An administrator pairs a display into a workspace they are a member of
//   and assigns only content they may read themselves (checkContent with
//   their own rights as the background sees them): administering the
//   instance gives nobody a look into a workspace.
// - Content somebody else assigned stays theirs while its place, seconds or
//   time slot change; new or changed content – or "Show as me" – belongs to
//   the administrator who saved it. Its title is only told to
//   administrators who may read it.
// - Pairing, assigning, revoking and declining are in the activity log and
//   are security events, without page titles.
import { z } from "zod";
import { all, audit, id, lockFor, one, run, transaction } from "../db";
import { HttpError } from "../auth";
import { requireOpsAdmin } from "../admin-ops";
import { allow } from "../action-limits";
import { mediaServerConfigured } from "../calls/media-config";
import { ct } from "../content-locale";
import { validZone } from "../date-values";
import { isEncryptedPage } from "../e2ee-server";
import { isLocale } from "../i18n";
import { memberRole, pageRole } from "../permissions";
import { securityEvent } from "../security-events";
import { behindJournalPin } from "../workflows/runner";
import type { Identity, Page } from "../types";
import { qrFits } from "../qr";
import { leaveAllCalls } from "./call-rooms";
import { signalDisplay } from "./events";
import { endPresentations } from "./present-store";
import { endShares } from "./share";
import { acceptPairing, declinePairing, pendingDisplay } from "./pairing";
import { checkContent } from "./render";
import { displaySchedule, EMPTY_SCHEDULE, type DisplaySchedule } from "./schedule";
import {
  DISPLAY_APPEARANCES,
  DISPLAY_ITEM_TYPES,
  DISPLAY_KINDS,
  ONLINE_MS,
  displayItems,
  displayRow,
  displaysOn,
  endDisplayToken,
  messageOf,
  scheduleOf,
  type DisplayItem,
  type ItemConfig,
  type DisplayMessage,
  type DisplayRow,
} from "./store";
import { itemTitle, renderContext, sharerIdentity } from "./state";
import type { DisplayItemType } from "./types";

export const MAX_DISPLAYS = 500;
export const MAX_DISPLAY_ITEMS = 50;

/* ---------- What the section shows ---------- */

export type AdminDisplayItem = {
  id: string;
  type: DisplayItemType;
  // null: as the title; sent back like that it stays as it is.
  config: ItemConfig | null;
  // null: this administrator may not read it.
  title: string | null;
  seconds: number | null;
  slot: string;
  sharedBy: { id: string; name: string } | null;
  mine: boolean;
  unavailable: boolean;
};
export type AdminDisplay = {
  id: string;
  name: string;
  kind: DisplayRow["kind"];
  workspace: { id: string; name: string; member: boolean } | null;
  room: { id: string; name: string } | null;
  platform: DisplayRow["platform"];
  model: string;
  appVersion: string;
  osVersion: string;
  // "signedOut": without a token (signed itself out, 90 days away).
  status: "online" | "offline" | "waiting" | "signedOut";
  lastSeenAt: number | null;
  // What it says it shows: an item's id or a word of the contract; newer
  // apps may say words this server does not know.
  showing: string;
  error: string;
  lang: string | null;
  deviceLang: string;
  zone: string;
  appearance: DisplayRow["appearance"];
  // Members of its workspace may present on it (#1479).
  present: boolean;
  rotateSeconds: number;
  // Laptops may share their screen to it (a TV in a room).
  screenShare: boolean;
  schedule: DisplaySchedule;
  message: DisplayMessage | null;
  items: AdminDisplayItem[];
};
export type AdminDisplays = {
  enabled: boolean;
  displays: AdminDisplay[];
  workspaces: { id: string; name: string }[];
  // workspaces: null for a room of every workspace.
  // Calls over the media server: without it no room joins and no laptop shares.
  mediaServer: boolean;
  rooms: { id: string; name: string; workspaces: string[] | null }[];
};

async function rooms(): Promise<{ id: string; name: string; workspaces: string[] | null }[]> {
  const links = await all<{ room_id: string; workspace_id: string }>("SELECT room_id,workspace_id FROM room_workspaces");
  return (await all<{ id: string; name: string; all_workspaces: number }>("SELECT id,name,all_workspaces FROM rooms ORDER BY position,lower(name)")).map((r) => ({
    id: r.id,
    name: r.name,
    workspaces: r.all_workspaces ? null : links.filter((l) => l.room_id === r.id).map((l) => l.workspace_id),
  }));
}
const opensTo = (room: { workspaces: string[] | null }, workspaceId: string | null) => !!workspaceId && (!room.workspaces || room.workspaces.includes(workspaceId));
const workspacesOf = async (user: Identity) =>
  await all<{ id: string; name: string }>("SELECT w.id,w.name FROM workspaces w JOIN members m ON m.workspace_id=w.id WHERE m.user_id=? ORDER BY lower(w.name)", user.id);

function statusOf(row: DisplayRow, now: number): AdminDisplay["status"] {
  if (!row.token_hash) return "signedOut";
  if (!row.first_used_at) return "waiting";
  return now - Number(row.last_seen_at ?? 0) < ONLINE_MS ? "online" : "offline";
}

export async function adminDisplays(actor: Identity, now = Date.now()): Promise<AdminDisplays> {
  const user = requireOpsAdmin(actor);
  const rows = await all<DisplayRow>("SELECT * FROM displays ORDER BY lower(name),id");
  const own = await workspacesOf(user);
  const roomList = await rooms();
  const workspaces = new Map((await all<{ id: string; name: string }>("SELECT id,name FROM workspaces WHERE id IN (SELECT workspace_id FROM displays)")).map((w) => [w.id, w.name]));
  const names = new Map((await all<{ id: string; name: string }>("SELECT id,name FROM users WHERE id IN (SELECT shared_by FROM display_items)")).map((u) => [u.id, u.name]));
  const displays: AdminDisplay[] = [];
  for (const row of rows) {
    const items: AdminDisplayItem[] = [];
    for (const item of await displayItems(row.id)) {
      const theirs = await itemTitle(item, await renderContext(row, item.sharedBy, now));
      const mine = item.sharedBy === user.id;
      const title = mine ? theirs : await itemTitle(item, await renderContext(row, user.id, now));
      items.push({
        id: item.id,
        type: item.type,
        config: mine || title !== null ? item.config : null,
        title,
        seconds: item.seconds,
        slot: item.slot,
        sharedBy: item.sharedBy ? { id: item.sharedBy, name: names.get(item.sharedBy) ?? "" } : null,
        mine,
        unavailable: theirs === null,
      });
    }
    const room = roomList.find((r) => r.id === row.room_id && opensTo(r, row.workspace_id));
    displays.push({
      id: row.id,
      name: row.name,
      kind: row.kind,
      workspace: row.workspace_id ? { id: row.workspace_id, name: workspaces.get(row.workspace_id) ?? "", member: own.some((w) => w.id === row.workspace_id) } : null,
      room: room ? { id: room.id, name: room.name } : null,
      platform: row.platform,
      model: row.model,
      appVersion: row.app_version,
      osVersion: row.os_version,
      status: statusOf(row, now),
      lastSeenAt: row.last_seen_at === null ? null : Number(row.last_seen_at),
      showing: row.showing,
      error: row.error,
      lang: row.lang,
      deviceLang: row.device_lang,
      zone: row.zone,
      appearance: row.appearance,
      present: !!row.present,
      rotateSeconds: Number(row.rotate_seconds),
      screenShare: !!Number(row.screen_share),
      schedule: scheduleOf(row),
      message: messageOf(row, now),
      items,
    });
  }
  return { enabled: await displaysOn(), displays, workspaces: own, mediaServer: mediaServerConfigured(), rooms: roomList };
}

/* ---------- Actions ---------- */

const name = z.string().trim().min(1).max(80);
const zone = z.string().max(64).refine(validZone);
const roomId = z.string().min(1).max(64).nullable();
const code = z.string().max(40);
const pairAction = z.object({ action: z.literal("pair"), code, name, kind: z.enum(DISPLAY_KINDS), workspaceId: z.uuid(), roomId, zone, displayId: z.uuid().nullable().default(null) }).strict();
const saveAction = z
  .object({
    action: z.literal("save"),
    id: z.uuid(),
    name,
    kind: z.enum(DISPLAY_KINDS),
    roomId,
    appearance: z.enum(DISPLAY_APPEARANCES),
    lang: z.string().refine(isLocale).nullable(),
    zone,
    // Left out by an older page: as they were.
    screenShare: z.boolean().optional(),
    present: z.boolean().optional(),
  })
  .strict();
const uuid = z.uuid();
// What a display can draw as a code, counted in bytes (lib/qr.ts).
const qrContent = z.string().trim().min(1).refine(qrFits);
const page = z.object({ pageId: uuid }).strict();
const view = z.object({ pageId: uuid, viewId: z.string().min(1).max(100) }).strict();
export const itemConfigSchemas = {
  dashboard: page,
  page,
  picture: page,
  board: view,
  calendar: view,
  announcements: view,
  roomPlan: z.object({ roomIds: z.array(z.string().min(1).max(64)).min(1).max(40) }).strict(),
  welcome: z
    .object({ headline: z.string().trim().min(1).max(120), guests: z.array(z.string().trim().min(1).max(120)).max(12), text: z.string().trim().max(1000), imageFileId: z.uuid().optional() })
    .strict(),
  qr: z
    .object({ items: z.array(z.object({ title: z.string().trim().min(1).max(80), text: z.string().trim().max(200), qr: qrContent }).strict()).min(1).max(6) })
    .strict(),
} satisfies Record<DisplayItemType, z.ZodType<ItemConfig>>;
const itemInput = z
  .object({
    id: uuid.optional(),
    type: z.enum(DISPLAY_ITEM_TYPES),
    config: z.unknown(),
    seconds: z.number().int().min(5).max(3600).nullable(),
    slot: z.string().max(40).default(""),
    // "Show as me": content somebody else assigned.
    assign: z.boolean().default(false),
  })
  .strict();
const contentAction = z
  .object({ action: z.literal("content"), id: uuid, rotateSeconds: z.number().int().min(5).max(3600), items: z.array(itemInput).max(MAX_DISPLAY_ITEMS), schedule: displaySchedule })
  .strict();
const messageAction = z
  .object({ action: z.literal("message"), id: uuid, text: z.string().trim().min(1).max(300), level: z.enum(["info", "urgent"]), minutes: z.number().int().min(1).max(1440) })
  .strict();
const targetsAction = z.object({ action: z.literal("targets"), workspaceId: uuid, type: z.enum(["dashboard", "board", "calendar", "announcements", "page", "picture"]), query: z.string().max(200).default("") }).strict();
const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pair.check"), code }).strict(),
  z.object({ action: z.literal("pair.decline"), code }).strict(),
  pairAction,
  saveAction,
  contentAction,
  messageAction,
  z.object({ action: z.literal("message.clear"), id: uuid }).strict(),
  z.object({ action: z.literal("identify"), id: uuid }).strict(),
  z.object({ action: z.literal("reload"), id: uuid }).strict(),
  z.object({ action: z.literal("remove"), id: uuid }).strict(),
  targetsAction,
]);

async function requireDisplay(displayId: string) {
  const row = await displayRow(displayId);
  if (!row) throw new HttpError(404, ct("Dieses Display gibt es nicht mehr.", "This display no longer exists."));
  return row;
}
// A room open to the display's workspace.
async function checkRoom(workspaceId: string | null, wanted: string | null) {
  if (wanted && !(await rooms()).some((r) => r.id === wanted && opensTo(r, workspaceId))) throw new HttpError(404, ct("Diesen Raum gibt es in dem Arbeitsbereich nicht.", "This room doesn't exist in the workspace."));
}

// Its room leaves the call it is in through this display, a laptop on it stops.
async function endPresence(displayId: string) {
  await leaveAllCalls(displayId);
  await endShares(displayId);
}

async function pair(user: Identity, headers: Headers | null, b: z.infer<typeof pairAction>, now: number) {
  if (!(await displaysOn())) throw new HttpError(409, ct("Displays sind ausgeschaltet. Schalte sie zuerst ein.", "Displays are switched off. Switch them on first."));
  if (!(await memberRole(user, b.workspaceId))) throw new HttpError(403, ct("Wähle einen Arbeitsbereich, in dem du Mitglied bist.", "Choose a workspace you are a member of."));
  await checkRoom(b.workspaceId, b.roomId);
  let replaced: string | null = null;
  const display = await acceptPairing(
    user.id,
    headers,
    b.code,
    async (device, tokenHash) => {
      const facts = [device.platform, device.model, device.appVersion, device.osVersion, device.deviceId, device.lang] as const;
      if (b.displayId) {
        // A new screen takes over an entry that signed out, or the same
        // device its own again: the administrator chose it by name.
        const existing = await requireDisplay(b.displayId);
        if (existing.token_hash && existing.device_id !== device.deviceId) throw new HttpError(409, ct("Dieses Display ist noch angemeldet.", "This display is still signed in."));
        if (existing.workspace_id !== b.workspaceId) throw new HttpError(409, ct("Dieses Display gehört zu einem anderen Arbeitsbereich.", "This display belongs to another workspace."));
        await run(
          "UPDATE displays SET name=?,kind=?,room_id=?,zone=?,platform=?,model=?,app_version=?,os_version=?,device_id=?,device_lang=?,token_hash=?,paired_at=?,first_used_at=NULL,last_seen_at=NULL,showing='',error='',uptime=NULL WHERE id=?",
          b.name,
          b.kind,
          b.roomId,
          b.zone,
          ...facts,
          tokenHash,
          now,
          existing.id,
        );
        if (existing.token_hash) replaced = existing.id;
        return { id: existing.id };
      }
      await lockFor("displays");
      if (Number((await one<{ n: number }>("SELECT COUNT(*) n FROM displays"))?.n || 0) >= MAX_DISPLAYS)
        throw new HttpError(409, ct(`Höchstens ${MAX_DISPLAYS} Displays je Instanz.`, `At most ${MAX_DISPLAYS} displays per instance.`));
      const displayId = id();
      await run(
        "INSERT INTO displays(id,workspace_id,room_id,name,kind,zone,platform,model,app_version,os_version,device_id,device_lang,token_hash,schedule,created_by,created_at,paired_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        displayId,
        b.workspaceId,
        b.roomId,
        b.name,
        b.kind,
        b.zone,
        ...facts,
        tokenHash,
        JSON.stringify(EMPTY_SCHEDULE),
        user.id,
        now,
        now,
      );
      return { id: displayId };
    },
    now,
  );
  // The device's earlier token is no token any more.
  if (replaced) {
    signalDisplay(replaced, "end");
    await endPresence(replaced);
  }
  await audit(user.id, "display.pair", display.id, b.name);
  return display.id;
}

const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : value;

async function saveContent(user: Identity, b: z.infer<typeof contentAction>, now: number) {
  const row = await requireDisplay(b.id);
  const before = new Map((await displayItems(row.id)).map((i) => [i.id, i]));
  const slots = new Set(b.schedule.slots.map((s) => s.id));
  const seen = new Set<string>();
  const next: DisplayItem[] = [];
  const assigned: DisplayItem[] = [];
  let mine: Awaited<ReturnType<typeof renderContext>> | undefined;
  for (const input of b.items) {
    const stored = input.id ? before.get(input.id) : undefined;
    const unseen = input.config === null && stored?.type === input.type;
    if ((stored && seen.has(stored.id)) || (unseen && input.assign)) throw new HttpError(400, "Ungültige Eingabe.");
    const config = unseen ? stored.config : itemConfigSchemas[input.type].parse(input.config);
    const kept = !!stored && stored.type === input.type && same(stored.config, config) && (!input.assign || stored.sharedBy === user.id);
    const item: DisplayItem = {
      id: stored?.id ?? id(),
      displayId: row.id,
      slot: slots.has(input.slot) ? input.slot : "",
      type: input.type,
      config: kept ? stored.config : config,
      seconds: input.seconds,
      sharedBy: kept ? stored.sharedBy : user.id,
    };
    if (!kept) {
      if (mine === undefined) {
        if (!row.workspace_id || !(await memberRole(user, row.workspace_id)))
          throw new HttpError(403, ct("Inhalte weist nur zu, wer Mitglied im Arbeitsbereich des Displays ist.", "Only members of the display's workspace assign content to it."));
        mine = await renderContext(row, user.id, now);
      }
      if (!mine) throw new HttpError(403, "Keine Berechtigung für diese Seite.");
      // The rooms of a plan are the workspace's (their names show on it).
      if ("roomIds" in config) for (const wanted of config.roomIds) await checkRoom(row.workspace_id, wanted);
      await checkContent(item.type, item.config, mine);
      assigned.push(item);
    }
    seen.add(item.id);
    next.push(item);
  }
  await transaction(async () => {
    await lockFor(`display:${row.id}`);
    await run("DELETE FROM display_items WHERE display_id=?", row.id);
    for (const [position, item] of next.entries())
      await run(
        "INSERT INTO display_items(id,display_id,position,slot,type,config,seconds,shared_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        item.id,
        row.id,
        position,
        item.slot,
        item.type,
        JSON.stringify(item.config),
        item.seconds,
        item.sharedBy,
        now,
      );
    await run("UPDATE displays SET rotate_seconds=?,schedule=? WHERE id=?", b.rotateSeconds, JSON.stringify(b.schedule), row.id);
    // Types and ids only: page titles may be nobody else's business.
    for (const item of assigned) await audit(user.id, "display.assign", row.id, `${item.type}${"pageId" in item.config ? ` ${item.config.pageId}` : ""}`);
    const removed = [...before.keys()].filter((itemId) => !seen.has(itemId)).length;
    if (removed) await audit(user.id, "display.unassign", row.id, String(removed));
  });
}

export type DisplayTarget = { id: string; title: string; place: string; views: { id: string; name: string }[] };
const KIND_OF = { dashboard: "dashboard", page: "document", picture: "whiteboard", board: "database", calendar: "database", announcements: "database" } as const;
// Pages (or databases with their fitting views) this administrator may put
// on a display of the workspace.
async function targets(user: Identity, b: z.infer<typeof targetsAction>): Promise<DisplayTarget[]> {
  const me = await sharerIdentity(user.id);
  if (!me || !(await memberRole(me, b.workspaceId))) return [];
  const needle = `%${b.query.trim().toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await all<Page & { space: string; views: string | null }>(
    "SELECT p.*,s.name space,d.views FROM pages p JOIN spaces s ON s.id=p.space_id LEFT JOIN databases d ON d.page_id=p.id WHERE p.workspace_id=? AND p.kind=? AND p.deleted_at IS NULL AND p.archived_at IS NULL AND lower(p.title) LIKE ? ESCAPE '\\' ORDER BY p.updated_at DESC LIMIT 200",
    b.workspaceId,
    KIND_OF[b.type],
    needle,
  );
  const found: DisplayTarget[] = [];
  for (const { space, views: stored, ...page } of rows) {
    if (found.length >= 20) break;
    let views: DisplayTarget["views"] = [];
    if (KIND_OF[b.type] === "database") {
      try {
        views = (JSON.parse(stored || "[]") as { id: string; name: string; type: string }[]).filter((v) => b.type === "announcements" || v.type === b.type).map((v) => ({ id: v.id, name: v.name }));
      } catch {}
      if (!views.length) continue;
    }
    if (!(await pageRole(me, page as Page)) || (await isEncryptedPage(page as Page)) || (await behindJournalPin(page as Page))) continue;
    found.push({ id: page.id, title: page.title, place: space, views });
  }
  return found;
}

export async function displayAdminAction(actor: Identity, headers: Headers | null, input: unknown, now = Date.now()): Promise<unknown> {
  const user = requireOpsAdmin(actor);
  const b = actions.parse(input);
  switch (b.action) {
    case "pair.check":
      return { device: await pendingDisplay(user.id, headers, b.code, now) };
    case "pair.decline":
      await declinePairing(user.id, headers, b.code, now);
      await audit(user.id, "display.decline", "instance");
      return await adminDisplays(user, now);
    case "pair": {
      const paired = await pair(user, headers, b, now);
      return { ...(await adminDisplays(user, now)), paired };
    }
    case "targets":
      return { targets: await targets(user, b) };
    case "save": {
      const row = await requireDisplay(b.id);
      if (b.roomId !== row.room_id) await checkRoom(row.workspace_id, b.roomId);
      const share = b.screenShare ?? !!Number(row.screen_share);
      await run("UPDATE displays SET name=?,kind=?,room_id=?,appearance=?,lang=?,zone=?,screen_share=?,present=? WHERE id=?", b.name, b.kind, b.roomId, b.appearance, b.lang, b.zone, share ? 1 : 0, (b.present ?? !!row.present) ? 1 : 0, row.id);
      if (share !== !!Number(row.screen_share)) await audit(user.id, "display.screenShare", row.id, share ? "on" : "off");
      // Another room, or no sharing any more: what runs through it ends.
      if (b.roomId !== row.room_id) await leaveAllCalls(row.id);
      if (b.roomId !== row.room_id || !share || b.kind !== "room") await endShares(row.id);
      await audit(user.id, "display.update", row.id, b.name);
      // Closed for presenting: whoever presents now is told.
      if (b.present === false) await endPresentations(row.id);
      signalDisplay(row.id, "state");
      return await adminDisplays(user, now);
    }
    case "content":
      await saveContent(user, b, now);
      signalDisplay(b.id, "state");
      return await adminDisplays(user, now);
    case "message": {
      const row = await requireDisplay(b.id);
      if (!allow(`display-message:${user.id}`, 60, 60_000, now)) throw new HttpError(429, ct("Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.", "Too many requests in a short time. Please try again later."));
      const message: DisplayMessage = { id: id(), text: b.text, level: b.level, until: now + b.minutes * 60_000 };
      await run("UPDATE displays SET message=? WHERE id=?", JSON.stringify(message), row.id);
      await audit(user.id, "display.message", row.id, b.level);
      signalDisplay(row.id, "state");
      return await adminDisplays(user, now);
    }
    case "message.clear":
      await run("UPDATE displays SET message=NULL WHERE id=?", b.id);
      signalDisplay(b.id, "state");
      return await adminDisplays(user, now);
    case "identify":
    case "reload":
      await requireDisplay(b.id);
      signalDisplay(b.id, b.action);
      return { ok: true };
    case "remove": {
      const row = await requireDisplay(b.id);
      await endPresence(row.id);
      await transaction(async () => {
        await endDisplayToken(row.id);
        await run("DELETE FROM displays WHERE id=?", row.id);
        await audit(user.id, "display.remove", row.id, row.name);
      });
      signalDisplay(row.id, "end");
      return await adminDisplays(user, now);
    }
  }
}

// The display signs itself out (DELETE /api/display/token).
export async function signOutDisplay(display: DisplayRow) {
  await endPresence(display.id);
  await endDisplayToken(display.id);
  securityEvent("display.revoked", { detail: `signed out ${display.id}` });
  signalDisplay(display.id, "end");
}
