// Files uploaded straight into a conversation (#951, decided in epic #956):
// "Hochladen" in the composer stores the file for the conversation, not for
// a page – files.page_id NULL, files.chat_channel_id the conversation
// (schema 171). Rules:
//
//   - Uploading: whoever may post there (lib/chat.ts chatAccess post), chat
//     on, not archived, never in an end-to-end encrypted space – like a
//     comment's attachment there (lib/upload-request.ts), the chat refuses
//     uploads in encrypted spaces instead of storing what the server could
//     read. Limits as for every upload: the largest file, the workspace's
//     quota (lib/instance-ops.ts workspaceBytes counts chat files) and the
//     person's storage (by files.created_by).
//   - Reading (GET /api/files/<id>, lib/file-access.ts): while the file is
//     not yet sent, only who uploaded it (and may still read the
//     conversation); once a message shows it, whoever may read the
//     conversation – nobody else, also not through a page or a share link.
//   - A chat file goes with its message: deleting the message, the
//     retention (lib/chat.ts pruneChatMessages), the conversation, its space
//     or workspace delete it. One never sent goes after CHAT_FILE_GRACE_MS
//     (unless a message sent later still carries it). A chat file is shown
//     by one message only.
//   - The media library lists the chat files of the conversations the
//     person may read ("Aus dem Chat"), without trash or reuse on pages.
//   - Export: the workspace archive carries the chat files of the channels
//     it exports (not direct conversations, never encrypted spaces).
import { closeSync, linkSync, mkdirSync, openSync, readSync, rmSync, statSync } from "node:fs";
import { z } from "zod";
import { all, id, one, run, sql, transaction } from "./db";
import { HttpError } from "./auth";
import { enforceQuota } from "./instance-ops";
import { enforceUserStorage, maxUploadMbFor } from "./user-limits";
import { publishUpload, unpublishUpload, uploadPath, uploadsDir } from "./storage";
import { sanitizeFileName, stripLocationFile, uploadMime } from "./upload-safety";
import { sha256File } from "./file-hashes";
import { imageInfo } from "./image-decode";
import { requireModuleIn } from "./workspace-modules";
import type { Identity } from "./types";
import type { ChatChannel } from "./chat";

export const CHAT_FILE_GRACE_MS = 24 * 3_600_000;
export const CHAT_FILE_TEXTS = {
  encrypted: "In verschlüsselten Bereichen lassen sich keine Dateien in den Chat hochladen.",
  noPost: "Du darfst in dieser Unterhaltung nicht schreiben.",
  archived: "Diese Unterhaltung ist archiviert.",
  readOnly: "Dieses API-Token darf nur lesen.",
} as const;

type ChatFileRow = { id: string; page_id: string | null; chat_channel_id: string | null; created_by: string | null; deleted_at?: string | null; name: string; mime: string; size: number };
const uuid = z.uuid();
const textTime = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

// The conversation a file is uploaded into, with the rights for it.
export async function chatUploadTarget(user: Identity, channelId: unknown) {
  const { requireChannel } = await import("./chat");
  const { channel, access } = await requireChannel(user, uuid.parse(channelId));
  if (user.apiScope === "read") throw new HttpError(403, CHAT_FILE_TEXTS.readOnly);
  await requireModuleIn("chat", channel.workspace_id);
  if (access.encrypted) throw new HttpError(409, CHAT_FILE_TEXTS.encrypted);
  if (channel.archived_at) throw new HttpError(409, CHAT_FILE_TEXTS.archived);
  if (!access.post) throw new HttpError(403, CHAT_FILE_TEXTS.noPost);
  return channel;
}

// The size a picture is shown in, read from its beginning (as far as the
// metadata before it may reach), so a message keeps its room free.
function pictureSize(path: string, mime: string) {
  if (!mime.startsWith("image/")) return null;
  const file = openSync(path, "r");
  try {
    const head = Buffer.alloc(1 << 20);
    const size = imageInfo(head.subarray(0, readSync(file, head, 0, head.length, 0)));
    return size?.width && size.height ? { width: size.width, height: size.height } : null;
  } finally {
    closeSync(file);
  }
}

// Stores an upload (the temporary file of lib/multipart-stream.ts or of an
// upload in parts) for the conversation: linked into place, the quota and
// the person's storage checked again with the insert.
export async function storeChatUpload(
  user: Identity,
  channel: Pick<ChatChannel, "id" | "workspace_id">,
  file: { name: string; type: string; path: string; size: number; head: Buffer },
) {
  const maxUpload = await maxUploadMbFor(user);
  if (file.size > maxUpload * 1024 * 1024) {
    const { uploadTooLarge } = await import("./upload-request");
    throw uploadTooLarge(maxUpload, user);
  }
  await enforceQuota(channel.workspace_id, file.size);
  await enforceUserStorage(user, file.size);
  const mime = uploadMime(file.type, file.name, file.head);
  // Photos lose their location, as everywhere.
  if (await stripLocationFile(file.path, mime)) file.size = statSync(file.path).size;
  const name = sanitizeFileName(file.name);
  const sha256 = await sha256File(file.path);
  const shown = pictureSize(file.path, mime);
  const fid = id();
  const path = uploadPath(fid);
  mkdirSync(uploadsDir(), { recursive: true });
  linkSync(file.path, path);
  rmSync(file.path, { force: true });
  try {
    await publishUpload(fid);
    await transaction(async () => {
      await enforceQuota(channel.workspace_id, file.size);
      await enforceUserStorage(user, file.size);
      await run(
        "INSERT INTO files(id,page_id,chat_channel_id,name,mime,size,created_by,sha256,width,height) VALUES(?,NULL,?,?,?,?,?,?,?,?)",
        fid,
        channel.id,
        name,
        mime,
        file.size,
        user.id,
        sha256,
        shown?.width ?? null,
        shown?.height ?? null,
      );
    }, user);
  } catch (error) {
    rmSync(path, { force: true });
    await unpublishUpload(fid).catch(() => {});
    throw error;
  }
  return { id: fid, url: `/api/files/${fid}`, name, mime, size: file.size, ...shown };
}

// Whether the person may read a chat file (see above).
export async function readableChatFile(user: Identity, file: { id: string; chat_channel_id?: string | null; created_by?: string | null; deleted_at?: string | null }) {
  if (!file.chat_channel_id || file.deleted_at) return false;
  const { mayReadChannel } = await import("./chat");
  const channel = await one<ChatChannel>("SELECT * FROM chat_channels WHERE id=?", file.chat_channel_id);
  if (!channel || !(await mayReadChannel(user, channel))) return false;
  const shown = await one(
    "SELECT 1 x FROM chat_attachments a JOIN chat_messages m ON m.id=a.message_id WHERE a.file_id=? AND m.channel_id=? AND m.deleted_at IS NULL LIMIT 1",
    file.id,
    channel.id,
  );
  if (shown) return true;
  // Not sent yet: its uploader only.
  return file.created_by === user.id && !(await one("SELECT 1 x FROM chat_attachments WHERE file_id=? LIMIT 1", file.id));
}

// What a chat file is to an attachment of `channel` by `user`: null when it
// is no chat file (a file of the media library: lib/chat.ts checks it);
// else whether it may be attached – uploaded into this conversation by
// this person, not yet shown by a message.
export async function chatFileAttachable(user: Pick<Identity, "id">, channel: Pick<ChatChannel, "id">, fileId: string): Promise<boolean | null> {
  const file = await one<ChatFileRow>("SELECT id,page_id,chat_channel_id,created_by,deleted_at FROM files WHERE id=?", fileId);
  if (!file || file.page_id || !file.chat_channel_id) return null;
  if (file.chat_channel_id !== channel.id || file.created_by !== user.id || file.deleted_at) return false;
  return !(await one("SELECT 1 x FROM chat_attachments WHERE file_id=? LIMIT 1", file.id));
}

// Deletes chat files for good: the upload once the transaction commits
// (pending_file_deletions, lib/db.ts), the object storage copy by the
// storage worker.
async function purge(ids: string[]) {
  if (!ids.length) return 0;
  await transaction(async () => {
    for (const fileId of ids) {
      await run("INSERT INTO pending_file_deletions(id) VALUES(?) ON CONFLICT DO NOTHING", fileId);
      await run("DELETE FROM files WHERE id=? AND page_id IS NULL AND chat_channel_id IS NOT NULL", fileId);
    }
  });
  return ids.length;
}
// Chat files by id (a call's recording past its retention, #954).
export const purgeChatFiles = (ids: string[]) => purge(ids);
// The chat files these messages show (before the messages or their
// attachments go).
export async function purgeChatFilesOfMessages(messageIds: string[]) {
  if (!messageIds.length) return 0;
  const files = await all<{ id: string }>(
    `SELECT DISTINCT f.id FROM chat_attachments a JOIN files f ON f.id=a.file_id WHERE a.message_id IN ${sql.jsonValues()} AND f.page_id IS NULL AND f.chat_channel_id IS NOT NULL`,
    JSON.stringify(messageIds),
  );
  return await purge(files.map((f) => f.id));
}
// Every chat file of these conversations (a conversation deleted).
export async function purgeChatFilesOfChannels(channelIds: string[]) {
  if (!channelIds.length) return 0;
  const files = await all<{ id: string }>(`SELECT id FROM files WHERE page_id IS NULL AND chat_channel_id IN ${sql.jsonValues()}`, JSON.stringify(channelIds));
  return await purge(files.map((f) => f.id));
}
// The worker's round (lib/chat-extras.ts chatDueRound): chat files whose
// conversation is gone (a space or workspace deleted), and uploads never
// sent after the grace time, unless a message sent later carries them.
// `olderThan`: also unsent ones older than this (the retention).
export async function sweepChatFiles(now = Date.now(), olderThan?: number) {
  const orphans = await all<{ id: string }>(
    "SELECT f.id FROM files f WHERE f.page_id IS NULL AND f.chat_channel_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM chat_channels c WHERE c.id=f.chat_channel_id) LIMIT 500",
  );
  const cut = textTime(Math.min(now - CHAT_FILE_GRACE_MS, olderThan ?? Infinity));
  const unsent = await all<{ id: string; chat_channel_id: string }>(
    "SELECT f.id,f.chat_channel_id FROM files f WHERE f.page_id IS NULL AND f.chat_channel_id IS NOT NULL AND f.created_at<? AND NOT EXISTS(SELECT 1 FROM chat_attachments a WHERE a.file_id=f.id) LIMIT 500",
    cut,
  );
  const waiting = unsent.length
    ? new Set(
        (await all<{ attachments: string }>(`SELECT attachments FROM chat_scheduled WHERE attachments IS NOT NULL AND channel_id IN ${sql.jsonValues()}`, JSON.stringify([...new Set(unsent.map((f) => f.chat_channel_id))]))).flatMap((r) => {
          try {
            return JSON.parse(r.attachments) as string[];
          } catch {
            return [];
          }
        }),
      )
    : new Set<string>();
  return await purge([...orphans.map((f) => f.id), ...unsent.filter((f) => !waiting.has(f.id)).map((f) => f.id)]);
}

// The media library's chat files (lib/media-library.ts): sent files of
// the conversations this person may read, newest first.
export type ChatMediaItem = { id: string; name: string; mime: string; size: number; created_at: string; url: string; channelId: string; messageId: string; kind: "direct" | "channel"; channelName: string | null; general: boolean };
export async function chatMediaItems(user: Identity, workspaceId: string, options: { kindSql?: string; query?: string } = {}): Promise<ChatMediaItem[]> {
  const { chatAccess, chatRole } = await import("./chat");
  if (!(await chatRole(user, workspaceId))) return [];
  const query = (options.query || "").trim().slice(0, 200);
  const rows = await all<{ id: string; name: string; mime: string; size: number; created_at: string; channel_id: string; message_id: string }>(
    `SELECT f.id,f.name,f.mime,f.size,f.created_at,f.chat_channel_id channel_id,MIN(a.message_id) message_id
     FROM files f JOIN chat_channels c ON c.id=f.chat_channel_id JOIN chat_attachments a ON a.file_id=f.id JOIN chat_messages m ON m.id=a.message_id AND m.deleted_at IS NULL
     WHERE f.page_id IS NULL AND c.workspace_id=? AND f.deleted_at IS NULL
     ${options.kindSql ? `AND ${options.kindSql}` : ""}
     ${query ? `AND ${sql.instr("lower(f.name)", "lower(?)")}>0` : ""}
     GROUP BY f.id,f.name,f.mime,f.size,f.created_at,f.chat_channel_id
     ORDER BY f.created_at DESC,f.id LIMIT 2000`,
    workspaceId,
    ...(query ? [query] : []),
  );
  const channels = new Map<string, ChatChannel | null>();
  const out: ChatMediaItem[] = [];
  for (const row of rows) {
    if (!channels.has(row.channel_id)) {
      const channel = await one<ChatChannel>("SELECT * FROM chat_channels WHERE id=?", row.channel_id);
      const access = channel ? await chatAccess(user, channel) : null;
      channels.set(row.channel_id, channel && access?.read && !access.encrypted ? channel : null);
    }
    const channel = channels.get(row.channel_id);
    if (!channel) continue;
    out.push({
      id: row.id,
      name: row.name || "Datei",
      mime: row.mime || "application/octet-stream",
      size: Number(row.size || 0),
      created_at: row.created_at,
      url: `/api/files/${row.id}`,
      channelId: channel.id,
      messageId: row.message_id,
      kind: channel.kind,
      // An encrypted name is never sent; a direct conversation has none.
      channelName: channel.kind === "direct" || channel.name_cipher ? null : channel.name,
      general: !!channel.general,
    });
  }
  return out;
}

// The chat files of the messages an archive exports (lib/archive.ts):
// their bytes are read from the uploads.
export async function chatArchiveFiles(messageIds: string[]) {
  if (!messageIds.length) return [];
  return await all<{ message_id: string; id: string; name: string; mime: string; size: number }>(
    `SELECT a.message_id,f.id,f.name,f.mime,f.size FROM chat_attachments a JOIN files f ON f.id=a.file_id WHERE a.message_id IN ${sql.jsonValues()} AND f.page_id IS NULL AND f.chat_channel_id IS NOT NULL AND f.deleted_at IS NULL ORDER BY a.position`,
    JSON.stringify(messageIds),
  );
}
