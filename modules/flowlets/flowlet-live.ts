// Live messages between the people who have the same Flowlet open (#1318,
// docs/specs/flowlets.md "Surfaces"): `live.send` in the frame, the grant
// "live". The messages pass through and are never stored or logged.
//
// - A room is one block: the Flowlet, the page that hosts it (with the
//   record, for a block in a record's content: only who may read the record
//   is let in, and without naming it one is in another room) and the
//   block's own id (a document's block id, a dashboard's tile, a database
//   view, a whiteboard element). The block joins it, says so again every
//   REJOIN_MS and leaves; a membership ends by itself after MEMBER_MS.
// - Joining and sending need the grant, an enabled Flowlet nobody blocked
//   and the right to read the host page (CHECK_MS at most remembered); a
//   message is delivered only to members, whose right to read the page is
//   checked again. Not in the demo, not with read tokens, not in end-to-end
//   encrypted spaces, never through share links (they have no account).
// - The sender appears as an id made from the frame's own random one: no
//   account, not to be chosen, a new one per frame. The names of people stay
//   with `user.self`.
// - The way back is the workspace's live channel (modules/workspaces/workspace-live.ts);
//   in a cluster the bus carries memberships and messages.
import { createHash } from "node:crypto";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { onBus, publish } from "@/modules/platform/cluster/bus";
import { one } from "@/modules/platform/db";
import { requirePlaintext } from "@/modules/auth/e2ee-server";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { pageRole } from "@/modules/workspaces/permissions";
import { rowRole } from "@/modules/record-access/row-access";
import { sendInWorkspace } from "@/modules/workspaces/workspace-live";
import { approvedGrantsOf, requireHost } from "./flowlets";
import { MAX_LIVE_BYTES, LIVE_PER_SECOND } from "@/modules/shared/flowlet-manifest";
import type { Identity, Page } from "@/modules/shared/types";

export const MEMBER_MS = 45_000;
const CHECK_MS = 3_000;
const MAX_MEMBERS = 100;
const MAX_ROOMS = 20_000;
// Everything one person's blocks send, and everything in one room.
const PERSON_PER_SECOND = 30;
const ROOM_PER_SECOND = 100;

// clientId → who, until when.
type Room = { workspaceId: string; pageId: string; members: Map<string, { user: string; until: number }> };
type LiveState = { rooms: Map<string, Room>; checked: Map<string, { until: number; workspaceId: string }>; bus: boolean };
const holder: typeof globalThis & { flowplanFlowletLive?: LiveState } = globalThis;
const state = (holder.flowplanFlowletLive ??= { rooms: new Map(), checked: new Map(), bus: false });

const meta = { room: z.string(), workspaceId: z.string(), pageId: z.string(), rowId: z.string().optional(), client: z.string() };
const busMessage = z.discriminatedUnion("k", [
  z.object({ ...meta, k: z.literal("join"), user: z.string() }),
  z.object({ ...meta, k: z.literal("leave") }),
  z.object({ ...meta, k: z.literal("message"), from: z.string(), data: z.unknown() }),
]);
type BusMessage = z.infer<typeof busMessage>;
type Meta = Pick<BusMessage, "room" | "workspaceId" | "pageId" | "rowId">;
type LiveData = Extract<BusMessage, { k: "message" }>["data"];
function listen() {
  if (state.bus) return;
  state.bus = true;
  onBus("flowlet-live", (payload) => {
    const received = busMessage.safeParse(payload);
    if (!received.success) return;
    const m = received.data;
    if (m.k === "join") join(m, m.client, m.user);
    else if (m.k === "leave") state.rooms.get(m.room)?.members.delete(m.client);
    else deliver(m, m.client, m.from, m.data).catch((error) => console.error("Flowlet live: a message was not delivered", error));
  });
}
function sweep(now = Date.now()) {
  for (const [key, room] of state.rooms) {
    for (const [client, member] of room.members) if (member.until <= now) room.members.delete(client);
    if (!room.members.size) state.rooms.delete(key);
  }
  for (const [key, entry] of state.checked) if (entry.until <= now) state.checked.delete(key);
}
function join(meta: Meta, client: string, user: string, now = Date.now()) {
  let room = state.rooms.get(meta.room);
  if (!room) {
    if (state.rooms.size >= MAX_ROOMS) sweep(now);
    if (state.rooms.size >= MAX_ROOMS) return false;
    state.rooms.set(meta.room, (room = { workspaceId: meta.workspaceId, pageId: meta.pageId, members: new Map() }));
  }
  for (const [id, member] of room.members) if (member.until <= now) room.members.delete(id);
  if (!room.members.has(client) && room.members.size >= MAX_MEMBERS) return false;
  // A client id belongs to who came with it first.
  const known = room.members.get(client);
  if (known && known.user !== user) return false;
  room.members.set(client, { user, until: now + MEMBER_MS });
  return true;
}
async function deliver(meta: Meta, client: string, from: string, data: LiveData) {
  const room = state.rooms.get(meta.room);
  if (!room) return;
  const now = Date.now();
  const people = new Set([...room.members].filter(([id, m]) => id !== client && m.until > now).map(([, m]) => m.user));
  if (!people.size) return;
  await sendInWorkspace(meta.workspaceId, people, { type: "flowlet", room: meta.room, from, data }, async (user) => await mayRead(user, meta.pageId, meta.rowId));
}
async function mayRead(user: Identity, pageId: string, rowId?: string) {
  const key = `read|${user.id}|${hostKey(pageId, rowId)}`;
  if ((state.checked.get(key)?.until ?? 0) > Date.now()) return true;
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
  if (!page || !(await pageRole(user, page))) return false;
  if (rowId && !(await mayReadRow(user, page, rowId))) return false;
  state.checked.set(key, { until: Date.now() + CHECK_MS, workspaceId: page.workspace_id });
  return true;
}

async function mayReadRow(user: Identity, page: Page, rowId: string) {
  const row = await one<{ id: string; access: string; created_by: string | null }>("SELECT * FROM rows WHERE id=? AND page_id=?", rowId, page.id);
  return !!row && !!(await rowRole(user, page, row));
}

const uuid = z.uuid();
const input = z.object({
  op: z.enum(["join", "send", "leave"]),
  pluginId: uuid,
  pageId: uuid,
  // The record whose content holds the block.
  rowId: uuid.optional(),
  block: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  // The frame's own random id (modules/flowlets/ui/flowlet-block.ts).
  client: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/),
  data: z.unknown().optional(),
});
const hostKey = (pageId: string, rowId?: string) => (rowId ? `${pageId}/${rowId}` : pageId);
const roomKey = (pluginId: string, pageId: string, block: string, rowId?: string) => `${pluginId}|${hostKey(pageId, rowId)}|${block}`;

// POST /api/flowlets/live {op, pluginId, pageId, rowId?, block, client, data?}
export async function flowletLive(user: Identity, body: Parameters<typeof input.parse>[0]) {
  const b = input.parse(body);
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht verfügbar.");
  listen();
  const room = roomKey(b.pluginId, b.pageId, b.block, b.rowId);
  if (b.op === "leave") {
    const known = state.rooms.get(room);
    if (known?.members.get(b.client)?.user === user.id) {
      known.members.delete(b.client);
      publish("flowlet-live", { k: "leave", room, workspaceId: known.workspaceId, pageId: b.pageId, client: b.client } satisfies BusMessage);
      if (!known.members.size) state.rooms.delete(room);
    }
    return { ok: true };
  }
  // Counted before anything is read.
  if (!allow(`flowlet-live:${user.id}`, PERSON_PER_SECOND, 1000) || (b.op === "send" && !allow(`flowlet-live:${user.id}:${room}`, LIVE_PER_SECOND, 1000)))
    throw new HttpError(429, "Zu viele Nachrichten in kurzer Zeit.");
  const workspaceId = await requireLive(user, b.pluginId, b.pageId, b.rowId);
  const meta: Meta = { room, workspaceId, pageId: b.pageId, rowId: b.rowId };
  // Names nobody: the frame's own random id, which only it knows.
  const from = createHash("sha256").update(`${room}|${b.client}`).digest("hex").slice(0, 16);
  if (b.op === "join") {
    if (!join(meta, b.client, user.id)) throw new HttpError(429, "Zu viele Personen haben dieses Flowlet offen.");
    publish("flowlet-live", { k: "join", ...meta, client: b.client, user: user.id } satisfies BusMessage);
    return { ok: true, id: from };
  }
  const data = b.data ?? null;
  if (Buffer.byteLength(JSON.stringify(data)) > MAX_LIVE_BYTES) throw new HttpError(413, "Die Nachricht ist zu groß (höchstens 2 KB).");
  if (!allow(`flowlet-live-room:${room}`, ROOM_PER_SECOND, 1000)) throw new HttpError(429, "Zu viele Nachrichten in kurzer Zeit.");
  // Only who has the block open sends; sending keeps the membership.
  if (!join(meta, b.client, user.id)) throw new HttpError(429, "Zu viele Personen haben dieses Flowlet offen.");
  publish("flowlet-live", { k: "message", ...meta, client: b.client, from, data } satisfies BusMessage);
  await deliver(meta, b.client, from, data);
  return { ok: true };
}
async function requireLive(user: Identity, pluginId: string, pageId: string, rowId?: string) {
  const key = `live|${user.id}|${pluginId}|${hostKey(pageId, rowId)}`;
  const known = state.checked.get(key);
  if (known && known.until > Date.now()) return known.workspaceId;
  const { workspaceId, grants } = await approvedGrantsOf(pluginId);
  const page = (await requireHost(user, { pageId }, workspaceId))!;
  await requireUnlocked(user, page);
  await requirePlaintext(page);
  if (rowId && !(await mayReadRow(user, page, rowId))) throw new HttpError(404, "Datensatz nicht gefunden.");
  if (!grants.includes("live")) throw new HttpError(403, "Dieses Flowlet hat die Berechtigung live nicht.");
  if (state.checked.size > 10_000) sweep();
  state.checked.set(key, { until: Date.now() + CHECK_MS, workspaceId });
  return workspaceId;
}
// Tests: how many frames are in a block's room; forget everything.
export const liveMembers = (pluginId: string, pageId: string, block: string) => state.rooms.get(roomKey(pluginId, pageId, block))?.members.size ?? 0;
export function resetFlowletLive() {
  state.rooms.clear();
  state.checked.clear();
}
