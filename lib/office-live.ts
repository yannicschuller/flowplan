// Editing office files in Flowplan's own editors: the one live channel all
// three of them use (components/office/). A room is one editing session of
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
// opens the file next gets them and saves them.
//
// Rights are asked anew with every request (officeAccess, as for WOPI), a
// room holds the file's WOPI lock (lib/office-locks.ts), so neither an
// office server nor a WebDAV client works on it at the same time. Somebody
// may still upload a new version meanwhile: then the room is over ("gone")
// and the editors say so.
//
// Everything kept counts: updates for who made them, the state for who sent
// it, both for the workspace (lib/user-limits.ts, lib/instance-ops.ts).
import { rmSync } from "node:fs";
import { all, id, lockFor, one, run, transaction } from "./db";
import { allow } from "./action-limits";
import { HttpError } from "./auth";
import { onBus, publish } from "./cluster/bus";
import { extensionOf } from "./file-kinds";
import { fileRow, replaceFileContent } from "./file-versions";
import { enforceQuota } from "./instance-ops";
import { instanceSettings } from "./instance-settings";
import { pageShielded } from "./journal-extras";
import { officeKindOf, OWN_OFFICE_MAX_BYTES, ownOfficeEdits, type OfficeKind, type OfficeMode } from "./office-edit";
import { lockFile, unlockFile } from "./office-locks";
import { OFFICE_TEXTS, officeServer } from "./office-server";
import { OFFICE_REFUSALS, officeAccess, type OfficeAccess } from "./office-sessions";
import { enforceUserStorage } from "./user-limits";
import type { Identity } from "./types";

export const OFFICE_LIVE_TEXTS = {
  gone: "Von dieser Datei gibt es inzwischen eine neue Fassung. Öffne sie neu, um weiterzuarbeiten.",
  large: "Diese Datei ist zu groß für den Editor. Du kannst sie herunterladen.",
  readOnly: "Du kannst diese Datei nur ansehen.",
  busy: "Diese Datei wird gerade in einem anderen Programm bearbeitet.",
  update: "Diese Änderung ist zu groß. Füge kleinere Bilder ein.",
  broken: "Die Datei konnte nicht gespeichert werden.",
} as const;
// Nobody heard of for this long: the room is empty (the streams report every
// 15 seconds).
export const EMPTY_MS = 60_000;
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
const gone = () => new HttpError(409, OFFICE_LIVE_TEXTS.gone);

async function access(user: Identity, fileId: string): Promise<OfficeAccess & { kind: OfficeKind }> {
  if (user.apiScope) throw new HttpError(403, OFFICE_REFUSALS.session);
  // Where an office server is, it opens the files.
  if (!(await instanceSettings()).officeEditors || (await officeServer())) throw new HttpError(404, OFFICE_TEXTS.off);
  const found = await officeAccess(user, fileId);
  if (await pageShielded(found.page.id)) throw new HttpError(409, OFFICE_REFUSALS.shielded);
  const extension = extensionOf(found.file.name),
    kind = officeKindOf(extension);
  if (!kind || !ownOfficeEdits(extension)) throw new HttpError(415, OFFICE_REFUSALS.format);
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
  file: { id: string; name: string; extension: string; kind: OfficeKind; version: number; size: number };
  page: { id: string; title: string; workspaceId: string };
  mode: OfficeMode;
  // Why it is only shown although the person may change the file.
  busy?: string;
  // null: nobody edits it, the file as it is stored.
  room: OfficeRoom | null;
};
const roomView = (room: Room): OfficeRoom => ({ generation: room.generation, lastSeq: room.last_seq, savedSeq: room.saved_seq, stateSeq: room.state_seq });
export async function openOfficeLive(user: Identity, fileId: string, view = false, now = Date.now()): Promise<OpenedOffice> {
  if (!allow(`office:${user.id}`, 300, 3_600_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  const { file, page, canEdit, kind } = await access(user, fileId);
  if (file.size > OWN_OFFICE_MAX_BYTES) throw new HttpError(413, OFFICE_LIVE_TEXTS.large);
  const edit = canEdit && !view;
  const opened = await transaction(async () => {
    await lockFor(`office:${fileId}`);
    const current = (await fileRow(fileId))!;
    let room = await roomOf(fileId);
    if (room && !fits(room, { ...current, version: Number(current.version) })) {
      await drop(room);
      room = undefined;
    }
    // Nobody is in it and all is saved: a new session, a new version.
    if (room && room.active_at < now - EMPTY_MS && room.saved_seq >= room.last_seq) {
      await drop(room);
      room = undefined;
    }
    if (!edit) return { room, busy: false };
    const generation = room?.generation ?? id();
    if (!(await lockFile(fileId, lockId(generation), now)).ok) return { room, busy: true };
    if (!room) {
      const lock = await one<{ session: string }>("SELECT session FROM office_locks WHERE file_id=?", fileId);
      await run("INSERT INTO office_rooms(file_id,generation,session,version,active_at) VALUES(?,?,?,?,?)", fileId, generation, lock!.session, Number(current.version), now);
      room = await roomOf(fileId);
    } else await run("UPDATE office_rooms SET active_at=? WHERE file_id=?", now, fileId);
    return { room, busy: false };
  });
  const latest = (await fileRow(fileId))!;
  // Those who only look at the file get to know that it is edited now.
  if (edit && opened.room) signal(fileId, { type: "room", generation: opened.room.generation });
  return {
    file: { id: fileId, name: latest.name || "", extension: extensionOf(latest.name || ""), kind, version: Number(latest.version), size: Number(latest.size || 0) },
    page: { id: page.id, title: page.title, workspaceId: page.workspace_id },
    mode: edit && !opened.busy ? "edit" : "view",
    ...(opened.busy ? { busy: OFFICE_LIVE_TEXTS.busy } : {}),
    room: opened.room ? roomView(opened.room) : null,
  };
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
    const room = await roomOf(fileId);
    if (room?.generation === update.generation) await drop(room);
    signal(fileId, { type: "gone", generation: update.generation });
    throw gone();
  }
  if (!done.known)
    signal(fileId, {
      type: "update",
      generation: update.generation,
      seq: done.seq,
      client: update.client,
      user: user.id,
      ...(update.data.length <= INLINE_BYTES ? { data: update.data.toString("base64") } : {}),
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
// from the new file with old updates on top.
export async function saveOfficeFile(user: Identity, fileId: string, generation: string, seq: number, incoming: { path: string; size: number; head: Buffer }): Promise<{ version: number; savedSeq: number }> {
  try {
    if (!isZip(incoming.head)) throw new HttpError(400, OFFICE_LIVE_TEXTS.broken);
    const { page } = await mayEdit(user, fileId);
    const room = await currentRoom(fileId, generation);
    if (seq <= room.saved_seq) return { version: room.version, savedSeq: room.saved_seq };
    if (seq > room.last_seq || room.state_seq === null || room.state_seq < seq) throw new HttpError(400, "Ungültige Eingabe.");
    const file = (await fileRow(fileId))!;
    if (!fits(room, { ...file, version: Number(file.version) })) {
      await drop(room);
      signal(fileId, { type: "gone", generation });
      throw gone();
    }
    const saved = await replaceFileContent(user, fileId, { path: incoming.path, name: file.name!, mime: file.mime!, size: incoming.size }, { session: room.session, expected: Number(file.version) });
    await run("UPDATE office_rooms SET version=?,saved_seq=CASE WHEN saved_seq>? THEN saved_seq ELSE ? END WHERE file_id=? AND generation=?", saved.version, seq, seq, fileId, generation);
    // Typing here keeps a protected page open, as in Flowplan itself.
    await (await import("./protected-pages")).renewWhileEditing(user, page);
    signal(fileId, { type: "saved", generation, seq, version: saved.version });
    return { version: saved.version, savedSeq: seq };
  } finally {
    rmSync(incoming.path, { force: true });
  }
}

// ---- Who is there --------------------------------------------------------

type Signal =
  | { type: "update"; generation: string; seq: number; client: string; user: string; data?: string }
  | { type: "presence"; client: string; user: { id: string; name: string }; data: unknown }
  | { type: "saved"; generation: string; seq: number; version: number }
  | { type: "room" | "gone"; generation: string };
type Listener = { client: string; send: (event: string) => void };
type Hub = { listeners: Map<string, Set<Listener>>; bus?: boolean };
const hub = ((globalThis as { flowplanOfficeLive?: Hub }).flowplanOfficeLive ??= { listeners: new Map() } as Hub);
function deliver(fileId: string, message: Signal) {
  const except = "client" in message ? message.client : null;
  for (const listener of [...(hub.listeners.get(fileId) ?? [])])
    if (listener.client !== except)
      try {
        listener.send(`data: ${JSON.stringify(message)}\n\n`);
      } catch {
        /* a stream that is just closing */
      }
}
function signal(fileId: string, message: Signal) {
  deliver(fileId, message);
  publish("office", { fileId, message });
}
export function watchOffice(fileId: string, client: string, send: Listener["send"]) {
  if (!hub.bus) {
    hub.bus = true;
    onBus("office", (payload) => {
      const { fileId: id, message } = payload as { fileId: string; message: Signal };
      deliver(id, message);
    });
  }
  const listener = { client, send };
  const set = hub.listeners.get(fileId) ?? new Set();
  hub.listeners.set(fileId, set.add(listener));
  return () => {
    set.delete(listener);
    if (!set.size && hub.listeners.get(fileId) === set) hub.listeners.delete(fileId);
  };
}
// Where somebody is in the file (a cell, a cursor, a slide): told to the
// others, never stored. `data` null: gone.
export async function tellOfficePresence(user: Identity, fileId: string, client: string, data: unknown) {
  await access(user, fileId);
  signal(fileId, { type: "presence", client, user: { id: user.id, name: user.name }, data });
}
// Asked by every stream now and then: may the person still read the file, and
// is the room the one they are in? An editor's stream keeps the room.
export async function officeStillOpen(user: Identity, fileId: string, generation: string | null, editing: boolean, now = Date.now()): Promise<{ lastSeq: number } | null> {
  const { canEdit } = await access(user, fileId);
  if (!generation) return { lastSeq: 0 };
  const room = await roomOf(fileId);
  if (!room || room.generation !== generation) return null;
  if (editing && canEdit) {
    await run("UPDATE office_rooms SET active_at=? WHERE file_id=? AND generation=?", now, fileId, generation);
    await lockFile(fileId, lockId(generation), now);
  }
  return { lastSeq: room.last_seq };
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
