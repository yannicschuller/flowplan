// Editing office files in Flowplan's own editors: the one live channel all
// three of them use (modules/office/ui/). A room is one editing session of
// one file. The editors turn every change into an update, bytes this server
// never looks into; it only puts them in order (`seq`), keeps them
// (office_updates) and hands them on (server-sent events here, the bus to
// the other instances). What an update means is the editor's business: for
// text documents Yjs, for spreadsheets and presentations commands that
// everybody applies in the server's order.
//
// The file itself is written by an editor, too: it sends its whole state up
// to a seq (the room's `state`, from which others can go on) and then the
// file made of it, which replaceFileContent() stores – all saves of a room
// are one version. A room whose changes are all saved goes when nobody is in
// it any more (officeLiveRound); one with unsaved changes stays, and whoever
// opens the file next gets them and saves them. When another version took the
// file's place before that, a browser still makes a file of them, and it is
// kept among the earlier versions (`rescue`, saveOfficeFile).
//
// Rights are asked anew with every request (officeAccess, as for WOPI), a
// room holds the file's WOPI lock (modules/office/office-locks.ts) from the first change
// until the last window is closed, so neither an office server nor a WebDAV
// client works on it at the same time. Somebody may still upload a new
// version meanwhile: then the room is over ("gone") and the editors say so.
//
// An open stream hears nothing more once its person may not read the file any
// longer: every message first looks whether rights have changed since the
// stream was last checked (accessStamp).
//
// Everything kept counts: updates for who made them, the state for who sent
// it, both for the workspace (modules/admin/user-limits.ts, modules/admin/instance-ops.ts).
import { rmSync } from "node:fs";
import { z } from "zod";
import { all, id, lockFor, one, run, transaction } from "@/modules/platform/db";
import { allow } from "@/modules/platform/action-limits";
import { HttpError } from "@/modules/platform/http-error";
import { onBus, publish } from "@/modules/platform/cluster/bus";
import { extensionOf } from "@/modules/files/file-kinds";
import { hasPeers } from "@/modules/platform/cluster/processes";
import { fileRow, keepAsVersion, replaceFileContent } from "@/modules/file-versions/file-versions";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { pageShielded } from "@/modules/workspaces/page-locks";
import { requirePage } from "@/modules/workspaces/permissions";
import { officeKindOf, OWN_OFFICE_MAX_BYTES, ownOfficeEdits, type OfficeKind, type OfficeMode } from "@/modules/files/office-edit";
import { currentLock, lockFile, newSession, unlockFile } from "./office-locks";
import { heldOverWebdav } from "@/modules/files/file-locks";
import { officeServer } from "./office-server";
import { OFFICE_TEXTS } from "@/modules/instance/office-server-address";
import { OFFICE_REFUSALS, officeAccess, type OfficeAccess } from "./office-sessions";
import { enforceUserStorage } from "@/modules/admin/user-limits";
import type { Identity } from "@/modules/shared/types";
import { parsedJson, type JsonValue } from "@/modules/shared/json-value";

export const OFFICE_LIVE_TEXTS = {
  gone: "Von dieser Datei gibt es inzwischen eine neue Fassung. Öffne sie neu, um weiterzuarbeiten.",
  large: "Diese Datei ist zu groß für den Editor. Du kannst sie herunterladen.",
  readOnly: "Du kannst diese Datei nur ansehen.",
  busy: "Diese Datei wird gerade in einem anderen Programm bearbeitet.",
  update: "Diese Änderung ist zu groß. Füge kleinere Bilder ein.",
  broken: "Die Datei konnte nicht gespeichert werden.",
  format: "Diese Art von Datei öffnet der Editor nicht. Du kannst sie herunterladen.",
  lost: "Die letzten Änderungen aus dem Editor fehlen: Eine neue Fassung kam, bevor sie in der Datei gespeichert waren.",
} as const;
// Nobody heard of for this long: the room is empty (the streams report every
// 15 seconds).
export const EMPTY_MS = 60_000;
// How long a room's lock outlives the last sign of an editor, and how long it
// waits for one whose connection just broke.
const LOCK_MS = 90_000,
  AWAY_MS = 20_000;
// Updates that are part of the state stay a while for those a little behind.
const BEHIND_MS = 2 * 60_000;
export const MAX_UPDATE_BYTES = 32 * 1024 * 1024;
export const MAX_STATE_BYTES = 96 * 1024 * 1024;
// Larger updates are announced only; the others fetch them.
const INLINE_BYTES = 48 * 1024;
const PAGE_BYTES = 4 * 1024 * 1024;
// What a person's own updates may grow by before their storage is asked
// again: summing it up for every key pressed would cost more than it saves.
const ASK_BYTES = 256 * 1024;

type Room = { file_id: string; generation: string; session: string; version: number; last_seq: number; saved_seq: number; state_seq: number | null; state_size: number; active_at: number };
const ROOM = "file_id,generation,session,version,last_seq,saved_seq,state_seq,state_size,active_at";
const roomOf = async (fileId: string) => {
  const row = await one<Room>(`SELECT ${ROOM} FROM office_rooms WHERE file_id=?`, fileId);
  return row && { ...row, version: Number(row.version), last_seq: Number(row.last_seq), saved_seq: Number(row.saved_seq), state_seq: row.state_seq === null ? null : Number(row.state_seq), state_size: Number(row.state_size), active_at: Number(row.active_at) };
};
const lockId = (generation: string) => `flowplan:${generation}`;
// The file as the room knows it: its own saves change the version, too.
const fits = (room: Room, file: { version: number; version_session?: string | null }) => file.version === room.version || (!!file.version_session && file.version_session === room.session);
async function drop(room: Room) {
  await run("DELETE FROM office_rooms WHERE file_id=? AND generation=?", room.file_id, room.generation);
  await unlockFile(room.file_id, lockId(room.generation));
}
const unsaved = (room: Room) => room.saved_seq < room.last_seq;
const gone = () => new HttpError(409, OFFICE_LIVE_TEXTS.gone);
// A save that comes after a newer one of the same room.
class Superseded extends Error {
  constructor(readonly room: Room) {
    super("office save superseded");
  }
}

async function access(user: Identity, fileId: string): Promise<OfficeAccess & { kind: OfficeKind }> {
  if (user.apiScope) throw new HttpError(403, OFFICE_REFUSALS.session);
  // Where an office server is, it opens the files.
  if (!(await instanceSettings()).officeEditors || (await officeServer())) throw new HttpError(404, OFFICE_TEXTS.off);
  const found = await officeAccess(user, fileId);
  if (await pageShielded(found.page.id)) throw new HttpError(409, OFFICE_REFUSALS.shielded);
  const extension = extensionOf(found.file.name),
    kind = officeKindOf(extension);
  if (!kind || !ownOfficeEdits(extension)) throw new HttpError(415, OFFICE_LIVE_TEXTS.format);
  return { ...found, kind };
}
async function mayEdit(user: Identity, fileId: string) {
  const found = await access(user, fileId);
  if (!found.canEdit) throw new HttpError(403, OFFICE_LIVE_TEXTS.readOnly);
  return found;
}
const currentRoom = async (fileId: string, generation: string) => {
  const room = await roomOf(fileId);
  if (!room || room.generation !== generation) throw gone();
  return room;
};

export type OfficeRoom = { generation: string; lastSeq: number; savedSeq: number; stateSeq: number | null };
export type OpenedOffice = {
  // `url`: the content the room began with, when that is not the current one.
  file: { id: string; name: string; extension: string; kind: OfficeKind; version: number; size: number; url?: string };
  // null: the person reads the file through another page that shows it, and
  // may not know of the one it lies on.
  page: { id: string; title: string; workspaceId: string } | null;
  mode: OfficeMode;
  // Why it is only shown although the person may change the file.
  busy?: string;
  // The room is over, and changes of it are in no file yet: this window makes
  // one of them (saveOfficeFile keeps it) and opens the file again.
  rescue?: true;
  // Something the person has to know.
  note?: string;
  // null: nobody edits it, the file as it is stored.
  room: OfficeRoom | null;
};
const roomView = (room: Room): OfficeRoom => ({ generation: room.generation, lastSeq: room.last_seq, savedSeq: room.saved_seq, stateSeq: room.state_seq });
// `fresh`: the changes of an earlier room that could not be kept are given up.
export async function openOfficeLive(user: Identity, fileId: string, view = false, now = Date.now(), fresh = false): Promise<OpenedOffice> {
  if (!allow(`office:${user.id}`, 300, 3_600_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  const { file, page, canEdit, kind } = await access(user, fileId);
  if (file.size > OWN_OFFICE_MAX_BYTES) throw new HttpError(413, OFFICE_LIVE_TEXTS.large);
  const edit = canEdit && !view;
  type Opening = { room: Room | undefined; busy?: true; rescue?: { url?: string }; lost?: true };
  const opened = await transaction(async (): Promise<Opening> => {
    await lockFor(`office:${fileId}`);
    const current = (await fileRow(fileId))!;
    let room = await roomOf(fileId),
      lost: true | undefined;
    if (room && !fits(room, { ...current, version: Number(current.version) })) {
      const old = room;
      room = undefined;
      if (unsaved(old)) {
        // Who only looks sees the file as it is; the changes wait.
        if (!edit) return { room };
        const base = await one<{ id: string }>("SELECT id FROM file_versions WHERE file_id=? AND version=?", fileId, old.version);
        // Without a state the changes only make sense on what they began with.
        if (!fresh && (base || old.state_seq !== null)) return { room: old, rescue: base ? { url: `/api/files/${fileId}?fileVersion=${base.id}` } : {} };
        lost = true;
      }
      await drop(old);
    }
    // Nobody is in it and all is saved: a new session, a new version.
    if (room && room.active_at < now - EMPTY_MS && !unsaved(room)) {
      await drop(room);
      room = undefined;
    }
    if (!edit) return { room };
    const generation = room?.generation ?? id();
    // Only opened, nothing is locked yet; what somebody has begun to change is.
    const free = room?.last_seq ? (await lockFile(fileId, lockId(generation), now, LOCK_MS)).ok : await lockFree(fileId, generation, now);
    if (!free) return { room, busy: true, lost };
    if (!room) {
      await run("INSERT INTO office_rooms(file_id,generation,session,version,active_at) VALUES(?,?,?,?,?)", fileId, generation, await newSession(fileId), Number(current.version), now);
      room = await roomOf(fileId);
    } else await run("UPDATE office_rooms SET active_at=? WHERE file_id=?", now, fileId);
    return { room, lost };
  });
  const latest = (await fileRow(fileId))!;
  // Those who only look at the file get to know that it is edited now.
  if (edit && opened.room && !opened.rescue) await signal(fileId, { type: "room", generation: opened.room.generation });
  return {
    file: { id: fileId, name: latest.name || "", extension: extensionOf(latest.name || ""), kind, version: Number(latest.version), size: Number(latest.size || 0), ...opened.rescue },
    page: await pageShown(user, page),
    mode: edit && !opened.busy ? "edit" : "view",
    ...(!!opened.busy && { busy: OFFICE_LIVE_TEXTS.busy }),
    ...(!!opened.rescue && { rescue: true as const }),
    ...(!!opened.lost && { note: OFFICE_LIVE_TEXTS.lost }),
    room: opened.room ? roomView(opened.room) : null,
  };
}
async function pageShown(user: Identity, page: OfficeAccess["page"]) {
  try {
    await requirePage(user, page.id);
    return { id: page.id, title: page.title, workspaceId: page.workspace_id };
  } catch (error) {
    if (error instanceof HttpError && (error.status === 403 || error.status === 404)) return null;
    throw error;
  }
}
// Nobody else holds the file: neither another lock here nor a network drive.
async function lockFree(fileId: string, generation: string | null, now: number) {
  const held = await currentLock(fileId, now);
  return held ? !!generation && held.lock_id === lockId(generation) : !(await heldOverWebdav(fileId, now));
}

// The room's state (null: none yet, the stored file is where it starts).
export async function officeState(user: Identity, fileId: string, generation: string): Promise<{ seq: number; data: Buffer } | null> {
  await access(user, fileId);
  const row = await one<{ state_seq: number | null; state: Uint8Array | null }>("SELECT state_seq,state FROM office_rooms WHERE file_id=? AND generation=?", fileId, generation);
  if (!row) throw gone();
  return row.state && row.state_seq !== null ? { seq: Number(row.state_seq), data: Buffer.from(row.state) } : null;
}

export type OfficeUpdate = { seq: number; client: string; user: string | null; data: string };
// What came after `after`, in pages. `reload`: too far behind, the updates
// are only in the state now.
export async function officeUpdates(user: Identity, fileId: string, generation: string, after: number): Promise<{ updates: OfficeUpdate[]; lastSeq: number; reload?: true }> {
  await access(user, fileId);
  const room = await currentRoom(fileId, generation);
  const sizes = await all<{ seq: number; size: number; kept: number }>("SELECT seq,size,CASE WHEN data IS NULL THEN 0 ELSE 1 END kept FROM office_updates WHERE file_id=? AND generation=? AND seq>? ORDER BY seq LIMIT 2000", fileId, generation, after);
  if (room.last_seq > after && (!sizes.length || Number(sizes[0].seq) !== after + 1 || sizes.some((s) => !Number(s.kept)))) return { updates: [], lastSeq: room.last_seq, reload: true };
  let bytes = 0,
    until = after;
  for (const s of sizes) {
    if (bytes && bytes + Number(s.size) > PAGE_BYTES) break;
    bytes += Number(s.size);
    until = Number(s.seq);
  }
  const rows = await all<{ seq: number; client: string; user_id: string | null; data: Uint8Array }>("SELECT seq,client,user_id,data FROM office_updates WHERE file_id=? AND generation=? AND seq>? AND seq<=? AND data IS NOT NULL ORDER BY seq", fileId, generation, after, until);
  return { updates: rows.map((r) => ({ seq: Number(r.seq), client: r.client, user: r.user_id, data: Buffer.from(r.data).toString("base64") })), lastSeq: room.last_seq };
}

export type NewUpdate = { generation: string; client: string; op: string; data: Buffer };
// Appends an update. The same `op` again (a request repeated after a lost
// answer) is answered with the seq it already has.
export async function pushOfficeUpdate(user: Identity, fileId: string, update: NewUpdate, now = Date.now()): Promise<{ seq: number }> {
  if (!update.data.length) throw new HttpError(400, "Ungültige Eingabe.");
  if (update.data.length > MAX_UPDATE_BYTES) throw new HttpError(413, OFFICE_LIVE_TEXTS.update);
  const { page } = await mayEdit(user, fileId);
  const done = await transaction(async () => {
    await lockFor(`office:${fileId}`);
    const room = await currentRoom(fileId, update.generation);
    const known = await one<{ seq: number }>("SELECT seq FROM office_updates WHERE file_id=? AND generation=? AND op=?", fileId, room.generation, update.op);
    if (known) return { seq: Number(known.seq), known: true };
    const file = (await fileRow(fileId))!;
    if (!fits(room, { ...file, version: Number(file.version) })) return { seq: 0, known: false };
    // From the first change on the file is this room's.
    if ((await currentLock(fileId, now))?.lock_id !== lockId(room.generation) && !(await lockFile(fileId, lockId(room.generation), now, LOCK_MS)).ok) throw new HttpError(409, OFFICE_LIVE_TEXTS.busy);
    const size = update.data.length;
    const mine = Number((await one<{ n: number | null }>("SELECT SUM(size) n FROM office_updates WHERE file_id=? AND user_id=?", fileId, user.id))?.n || 0);
    if (!mine || size > ASK_BYTES / 4 || Math.floor(mine / ASK_BYTES) !== Math.floor((mine + size) / ASK_BYTES)) {
      await enforceQuota(page.workspace_id, size);
      await enforceUserStorage(user, size);
    }
    const seq = room.last_seq + 1;
    await run("INSERT INTO office_updates(file_id,generation,seq,op,client,user_id,size,data,at) VALUES(?,?,?,?,?,?,?,?,?)", fileId, room.generation, seq, update.op, update.client, user.id, size, update.data, now);
    await run("UPDATE office_rooms SET last_seq=?,active_at=? WHERE file_id=?", seq, now, fileId);
    return { seq, known: false };
  });
  if (!done.seq) {
    await signal(fileId, { type: "gone", generation: update.generation });
    throw gone();
  }
  if (!done.known)
    await signal(fileId, {
      type: "update",
      generation: update.generation,
      seq: done.seq,
      client: update.client,
      user: user.id,
      ...(update.data.length <= INLINE_BYTES && { data: update.data.toString("base64") }),
    });
  return { seq: done.seq };
}

// The whole state up to `seq`, for whoever comes later. An older one than
// the room has is left out.
export async function storeOfficeState(user: Identity, fileId: string, generation: string, seq: number, data: Buffer, now = Date.now()): Promise<{ stateSeq: number }> {
  if (!data.length) throw new HttpError(400, "Ungültige Eingabe.");
  const { page } = await mayEdit(user, fileId);
  return await transaction(async () => {
    await lockFor(`office:${fileId}`);
    const room = await currentRoom(fileId, generation);
    if (seq > room.last_seq || seq < 0) throw new HttpError(400, "Ungültige Eingabe.");
    if (room.state_seq !== null && seq <= room.state_seq) return { stateSeq: room.state_seq };
    // Its updates go in a moment, so only what the state adds is new.
    const covered = Number((await one<{ n: number | null }>("SELECT SUM(size) n FROM office_updates WHERE file_id=? AND generation=? AND seq<=?", fileId, generation, seq))?.n || 0);
    const grows = Math.max(0, data.length - room.state_size - covered);
    if (grows) {
      await enforceQuota(page.workspace_id, grows);
      await enforceUserStorage(user, grows);
    }
    await run("UPDATE office_rooms SET state=?,state_size=?,state_seq=?,state_by=?,active_at=? WHERE file_id=?", data, data.length, seq, user.id, now, fileId);
    // The rows stay without their bytes: a repeated request finds its seq.
    await run("UPDATE office_updates SET data=NULL,size=0 WHERE file_id=? AND generation=? AND seq<=? AND at<?", fileId, generation, seq, now - BEHIND_MS);
    return { stateSeq: seq };
  });
}

const isZip = (head: Buffer) => head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4]));
// The file made of the state up to `seq` (received to `incoming`). The state
// has to be there first: whoever opens the file later starts from it, never
// from the new file with old updates on top. When another version is the
// file by now, this one, with everything the room had, joins the earlier
// versions (`kept`), and the room is over for good.
export async function saveOfficeFile(user: Identity, fileId: string, generation: string, seq: number, incoming: { path: string; size: number; head: Buffer }): Promise<{ version: number; savedSeq: number; kept?: boolean }> {
  try {
    if (!isZip(incoming.head)) throw new HttpError(400, OFFICE_LIVE_TEXTS.broken);
    const { page } = await mayEdit(user, fileId);
    const room = await currentRoom(fileId, generation);
    const file = (await fileRow(fileId))!;
    if (!fits(room, { ...file, version: Number(file.version) })) {
      if (seq !== room.last_seq) throw gone();
      const by = await one<{ user_id: string | null }>("SELECT user_id FROM office_updates WHERE file_id=? AND generation=? ORDER BY seq DESC LIMIT 1", fileId, generation);
      const kept = await keepAsVersion(user, fileId, incoming, by?.user_id ?? null, async () => {
        await lockFor(`office:${fileId}`);
        // Only the first of several windows.
        await drop(await currentRoom(fileId, generation));
      });
      return { version: Number(file.version), savedSeq: seq, kept };
    }
    if (seq <= room.saved_seq) return { version: room.version, savedSeq: room.saved_seq };
    if (seq > room.last_seq || room.state_seq === null || room.state_seq < seq) throw new HttpError(400, "Ungültige Eingabe.");
    // Another save may have come first since the room was read: asked again
    // and noted together with the content, so an older one never replaces it.
    const begin = async () => {
      await lockFor(`office:${fileId}`);
      const now = await currentRoom(fileId, generation);
      if (seq <= now.saved_seq) throw new Superseded(now);
      await run("UPDATE office_rooms SET saved_seq=? WHERE file_id=? AND generation=?", seq, fileId, generation);
    };
    const saved = await replaceFileContent(user, fileId, { path: incoming.path, name: file.name!, mime: file.mime!, size: incoming.size }, { session: room.session, expected: Number(file.version), begin });
    await run("UPDATE office_rooms SET version=CASE WHEN version>? THEN version ELSE ? END WHERE file_id=? AND generation=?", saved.version, saved.version, fileId, generation);
    // Typing here keeps a protected page open, as in Flowplan itself.
    await (await import("@/modules/page-locks/protected-pages")).renewWhileEditing(user, page);
    await signal(fileId, { type: "saved", generation, seq, version: saved.version });
    return { version: saved.version, savedSeq: seq };
  } catch (error) {
    if (error instanceof Superseded) return { version: error.room.version, savedSeq: error.room.saved_seq };
    throw error;
  } finally {
    rmSync(incoming.path, { force: true });
  }
}

// ---- Who is there --------------------------------------------------------

const signalSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("update"), generation: z.string(), seq: z.number(), client: z.string(), user: z.string(), data: z.string().optional() }),
  z.object({ type: z.literal("presence"), client: z.string(), user: z.object({ id: z.string(), name: z.string() }), data: parsedJson }),
  z.object({ type: z.literal("saved"), generation: z.string(), seq: z.number(), version: z.number() }),
  z.object({ type: z.literal("room"), generation: z.string() }),
  // `generation` null: for those who look at a file nobody edits; `version`
  // is the new one.
  z.object({ type: z.literal("gone"), generation: z.string().nullable(), version: z.number().optional() }),
]);
type Signal = z.infer<typeof signalSchema>;
const busSchema = z.object({ fileId: z.string(), message: signalSchema });
type Listener = { client: string; send: (event: string) => void } & StreamOptions & { stamp?: string; asked?: { stamp: string; may: Promise<boolean> } };
type StreamOptions = {
  // May the person still read the file? Asked again when rights changed; a
  // stream whose answer is no closes itself.
  check?: () => Promise<boolean>;
  // This window writes; `left`: it said that it closes.
  editing?: boolean;
  left?: () => void;
};
type Hub = { listeners: Map<string, Set<Listener>>; bus?: boolean };
const runtime: typeof globalThis & { flowplanOfficeLive?: Hub } = globalThis;
const hub: Hub = (runtime.flowplanOfficeLive ??= { listeners: new Map() });
// Everything that says who may read the file: its place, and the versions the
// database moves with every change of permissions, memberships and accounts
// (modules/platform/cache-versions.ts), whichever instance made it.
const accessStamp = async (fileId: string) =>
  JSON.stringify(
    await one(
      "SELECT f.page_id,f.deleted_at gone,p.space_id,p.deleted_at,p.archived_at,(SELECT version FROM cache_versions WHERE name='roles') roles,(SELECT version FROM cache_versions WHERE name='people') people FROM files f LEFT JOIN pages p ON p.id=f.page_id WHERE f.id=?",
      fileId,
    ),
  );
function may(listener: Listener, stamp: string): Promise<boolean> | true {
  if (!listener.check || listener.stamp === stamp) return true;
  if (listener.asked?.stamp !== stamp)
    listener.asked = {
      stamp,
      may: listener.check().then(
        (ok) => {
          if (ok) listener.stamp = stamp;
          return ok;
        },
        () => false,
      ),
    };
  return listener.asked.may;
}
async function deliver(fileId: string, message: Signal) {
  const except = "client" in message ? message.client : null;
  const listeners = [...(hub.listeners.get(fileId) ?? [])].filter((listener) => listener.client !== except);
  if (!listeners.length) return;
  const stamp = await accessStamp(fileId),
    event = `data: ${JSON.stringify(message)}\n\n`;
  await Promise.all(
    listeners.map(async (listener) => {
      const answer = may(listener, stamp);
      if (answer !== true && !(await answer)) return;
      try {
        listener.send(event);
      } catch {
        /* a stream that is just closing */
      }
    }),
  );
}
async function signal(fileId: string, message: Signal) {
  publish("office", { fileId, message });
  await deliver(fileId, message);
}
export function watchOffice(fileId: string, client: string, send: Listener["send"], options: StreamOptions = {}) {
  if (!hub.bus) {
    hub.bus = true;
    onBus("office", (payload) => {
      const { fileId: id, message } = busSchema.parse(payload);
      deliver(id, message).catch((error) => console.error("Office signal failed", error));
    });
  }
  const listener: Listener = { client, send, ...options };
  const set = hub.listeners.get(fileId) ?? new Set();
  hub.listeners.set(fileId, set.add(listener));
  return () => {
    if (!set.delete(listener)) return;
    if (!set.size && hub.listeners.get(fileId) === set) hub.listeners.delete(fileId);
    // It may only have lost its connection: a moment to come back.
    if (listener.editing) setTimeout(() => {
      freeLock(fileId).catch((error) => console.error("Office lock not released", error));
    }, AWAY_MS).unref?.();
  };
}
// Another version took the file's place, wherever it came from: a room that
// worked on the one before is over, and the file is free for others.
export async function officeFileReplaced(fileId: string) {
  const file = await fileRow(fileId),
    room = await roomOf(fileId);
  if (!file || (room && fits(room, { ...file, version: Number(file.version) }))) return;
  if (room) {
    await unlockFile(fileId, lockId(room.generation));
    await signal(fileId, { type: "gone", generation: room.generation });
  }
  await signal(fileId, { type: "gone", generation: null, version: Number(file.version) });
}
// Nobody writes in the file here any more: it is free, whether or not all
// changes are in it yet. Windows on another instance keep the lock with
// their next sign.
async function freeLock(fileId: string, now = Date.now()) {
  if ([...(hub.listeners.get(fileId) ?? [])].some((listener) => listener.editing)) return;
  const room = await roomOf(fileId);
  if (!room) return;
  if (hasPeers()) await run("UPDATE office_locks SET expires_at=? WHERE file_id=? AND lock_id=? AND expires_at>?", now + AWAY_MS, fileId, lockId(room.generation), now + AWAY_MS);
  else await unlockFile(fileId, lockId(room.generation), now);
}
// A window closes: what it had not sent yet comes along, in its order, and
// the file is free once no other window writes in it.
// `stays`: the browser asks before it closes the window; what waits is sent
// already, and the window goes only with the next one.
export async function leaveOffice(user: Identity, fileId: string, client: string, generation: string | null, updates: { op: string; data: string }[], stays = false) {
  await access(user, fileId);
  const push = async () => {
    if (generation) for (const { op, data } of updates) await pushOfficeUpdate(user, fileId, { generation, client, op, data: Buffer.from(data, "base64") });
  };
  if (stays) return await push();
  for (const listener of hub.listeners.get(fileId) ?? [])
    if (listener.client === client) {
      listener.editing = false;
      listener.left?.();
    }
  try {
    await push();
  } finally {
    await signal(fileId, { type: "presence", client, user: { id: user.id, name: user.name }, data: null });
    await freeLock(fileId);
  }
}
// Where somebody is in the file (a cell, a cursor, a slide): told to the
// others, never stored. `data` null: gone.
export async function tellOfficePresence(user: Identity, fileId: string, client: string, data: JsonValue) {
  await access(user, fileId);
  await signal(fileId, { type: "presence", client, user: { id: user.id, name: user.name }, data });
}
// Asked by every stream when it opens, now and then, and when rights change:
// may the person still read the file, and is the room the one they are in
// (null: no)? Tells what the head of the editor shows. An editor's stream
// keeps the room, and its lock once something was changed.
export type OfficeNow = { lastSeq: number; name: string; page: { id: string; title: string } | null; canEdit: boolean; free: boolean };
export async function officeStillOpen(user: Identity, fileId: string, generation: string | null, editing: boolean, now = Date.now(), version?: number): Promise<OfficeNow | null> {
  const { file, page, canEdit } = await access(user, fileId);
  const room = await roomOf(fileId),
    fitting = !!room && fits(room, file);
  if (generation ? !fitting || room.generation !== generation : version !== undefined && !fitting && file.version !== version) return null;
  if (room && generation && editing && canEdit) {
    await run("UPDATE office_rooms SET active_at=? WHERE file_id=? AND generation=?", now, fileId, generation);
    if (room.last_seq) await lockFile(fileId, lockId(generation), now, LOCK_MS);
  }
  return { lastSeq: generation ? room!.last_seq : 0, name: file.name || "", page: await pageShown(user, page), canEdit, free: await lockFree(fileId, room?.generation ?? null, now) };
}

// With the reminders' round: rooms nobody is in any more, all saved.
export async function officeLiveRound(now = Date.now()) {
  for (const { file_id } of await all<{ file_id: string }>("SELECT file_id FROM office_rooms WHERE active_at<? AND saved_seq>=last_seq LIMIT 200", now - 2 * EMPTY_MS)) {
    await transaction(async () => {
      await lockFor(`office:${file_id}`);
      const room = await roomOf(file_id);
      if (room && room.active_at < now - 2 * EMPTY_MS && room.saved_seq >= room.last_seq) await drop(room);
    });
  }
}
