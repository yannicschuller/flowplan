// Files uploaded straight into a conversation (#951, decided in epic #956):
// "Hochladen" in the composer stores the file for the conversation, not for
// a page – files.page_id NULL, files.chat_channel_id the conversation
// (schema 171). Rules:
//
//   - Uploading: whoever may post there (modules/chat/chat-access.ts chatAccess post), chat
//     on, not archived, never in an end-to-end encrypted space – like a
//     comment's attachment there (modules/databases/upload-request.ts), the chat refuses
//     uploads in encrypted spaces instead of storing what the server could
//     read. Limits as for every upload: the largest file, the workspace's
//     quota (modules/admin/instance-ops.ts workspaceBytes counts chat files) and the
//     person's storage (by files.created_by).
//   - Reading (GET /api/files/<id>, modules/files/file-access.ts): while the file is
//     not yet sent, only who uploaded it (and may still read the
//     conversation); once a message shows it, whoever may read the
//     conversation – nobody else, also not through a page or a share link.
//   - A chat file goes with its message: deleting the message, the
//     retention (modules/chat/chat.ts pruneChatMessages), the conversation, its space
//     or workspace delete it. One never sent goes after CHAT_FILE_GRACE_MS
//     (unless a message sent later still carries it). A chat file is shown
//     by one message only.
//   - The media library lists the chat files of the conversations the
//     person may read ("Aus dem Chat"), without trash or reuse on pages.
//   - Export: the workspace archive carries the chat files of the channels
//     it exports (not direct conversations, never encrypted spaces).
import { linkSync, mkdirSync, rmSync, statSync } from "node:fs";
import { and, eq, inArray, isNotNull, isNull, lt, notExists, sql as q } from "drizzle-orm";
import { all, id, one, sql, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { chatAttachmentsTable } from "@/modules/platform/db-schema/chat-attachments";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pendingFileDeletionsTable } from "@/modules/platform/db-schema/pending-file-deletions";
import { chatScheduledTable } from "./db-schema/chat-scheduled";
import { HttpError } from "@/modules/platform/http-error";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { enforceUserStorage, maxUploadMbFor } from "@/modules/admin/user-limits";
import { publishUpload, unpublishUpload, uploadPath, uploadsDir } from "@/modules/platform/storage";
import { sanitizeFileName, stripLocationFile, uploadMime } from "@/modules/files/upload-safety";
import { sha256File } from "@/modules/files/file-hashes";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import type { Identity } from "@/modules/shared/types";
import { CHAT_TEXTS, chatAccess, chatRole, requireChannel, uuid, type ChatChannel } from "./chat-access";
import { attached } from "./chat-file-read";

export { readableChatFile } from "./chat-file-read";

export const CHAT_FILE_GRACE_MS = 24 * 3_600_000;
export const CHAT_FILE_TEXTS = {
  encrypted: "In verschlüsselten Bereichen lassen sich keine Dateien in den Chat hochladen.",
} as const;

const textTime = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

// The conversation a file is uploaded into, with the rights for it.
export async function chatUploadTarget(user: Identity, channelId: Parameters<typeof uuid.parse>[0]) {
  const { channel, access } = await requireChannel(user, uuid.parse(channelId));
  if (user.apiScope === "read") throw new HttpError(403, CHAT_TEXTS.readOnly);
  await requireModuleIn("chat", channel.workspace_id);
  if (access.encrypted) throw new HttpError(409, CHAT_FILE_TEXTS.encrypted);
  if (channel.archived_at) throw new HttpError(409, CHAT_TEXTS.archived);
  if (!access.post) throw new HttpError(403, CHAT_TEXTS.noPost);
  return channel;
}

// Stores an upload (the temporary file of modules/files/multipart-stream.ts or of an
// upload in parts) for the conversation: linked into place, the quota and
// the person's storage checked again with the insert.
export async function storeChatUpload(
  user: Identity,
  channel: Pick<ChatChannel, "id" | "workspace_id">,
  file: { name: string; type: string; path: string; size: number; head: Buffer },
) {
  const maxUpload = await maxUploadMbFor(user);
  if (file.size > maxUpload * 1024 * 1024) {
    const { uploadTooLarge } = await import("@/modules/files/upload-too-large");
    throw uploadTooLarge(maxUpload, user);
  }
  await enforceQuota(channel.workspace_id, file.size);
  await enforceUserStorage(user, file.size);
  const mime = uploadMime(file.type, file.name, file.head);
  // Photos lose their location, as everywhere.
  if (await stripLocationFile(file.path, mime)) file.size = statSync(file.path).size;
  const name = sanitizeFileName(file.name);
  const sha256 = await sha256File(file.path);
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
      await orm.insert(filesTable).values({ id: fid, page_id: null, chat_channel_id: channel.id, name, mime, size: file.size, created_by: user.id, sha256 });
    }, user);
  } catch (error) {
    rmSync(path, { force: true });
    await unpublishUpload(fid).catch((cleanup) => console.error("Chat upload: unpublish after a failed store failed", { fileId: fid, error: cleanup }));
    throw error;
  }
  return { id: fid, url: `/api/files/${fid}`, name, mime, size: file.size };
}

// What a chat file is to an attachment of `channel` by `user`: null when it
// is no chat file (a file of the media library: modules/chat/chat-messages.ts checks it);
// else whether it may be attached – uploaded into this conversation by
// this person, not yet shown by a message.
export async function chatFileAttachable(user: Pick<Identity, "id">, channel: Pick<ChatChannel, "id">, fileId: string): Promise<boolean | null> {
  const f = filesTable;
  const [file] = await orm
    .select({ id: f.id, page_id: f.page_id, chat_channel_id: f.chat_channel_id, created_by: f.created_by, deleted_at: f.deleted_at })
    .from(f)
    .where(eq(f.id, fileId))
    .limit(1);
  if (!file || file.page_id || !file.chat_channel_id) return null;
  if (file.chat_channel_id !== channel.id || file.created_by !== user.id || file.deleted_at) return false;
  return !(await attached(file.id));
}
// Deletes chat files for good: the upload once the transaction commits
// (pending_file_deletions, modules/platform/db.ts), the object storage copy by the
// storage worker.
async function purge(ids: string[]) {
  if (!ids.length) return 0;
  await transaction(async () => {
    for (const fileId of ids) {
      await orm.insert(pendingFileDeletionsTable).values({ id: fileId }).onConflictDoNothing();
      await orm.delete(filesTable).where(and(eq(filesTable.id, fileId), isNull(filesTable.page_id), isNotNull(filesTable.chat_channel_id)));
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
  const files = await orm
    .selectDistinct({ id: filesTable.id })
    .from(chatAttachmentsTable)
    .innerJoin(filesTable, eq(filesTable.id, chatAttachmentsTable.file_id))
    .where(and(inArray(chatAttachmentsTable.message_id, messageIds), isNull(filesTable.page_id), isNotNull(filesTable.chat_channel_id)));
  return await purge(files.map((f) => f.id));
}
// Every chat file of these conversations (a conversation deleted).
export async function purgeChatFilesOfChannels(channelIds: string[]) {
  if (!channelIds.length) return 0;
  const files = await orm.select({ id: filesTable.id }).from(filesTable).where(and(isNull(filesTable.page_id), inArray(filesTable.chat_channel_id, channelIds)));
  return await purge(files.map((f) => f.id));
}
// The worker's round (modules/chat/chat-extras.ts chatDueRound): chat files whose
// conversation is gone (a space or workspace deleted), and uploads never
// sent after the grace time, unless a message sent later carries them.
// `olderThan`: also unsent ones older than this (the retention).
export async function sweepChatFiles(now = Date.now(), olderThan?: number) {
  const f = filesTable;
  const chatFile = and(isNull(f.page_id), isNotNull(f.chat_channel_id));
  const orphans = await orm
    .select({ id: f.id })
    .from(f)
    .where(and(chatFile, notExists(orm.select({ x: q`1` }).from(chatChannelsTable).where(eq(chatChannelsTable.id, f.chat_channel_id)))))
    .limit(500);
  const cut = textTime(Math.min(now - CHAT_FILE_GRACE_MS, olderThan ?? Infinity));
  const unsent = await orm
    .select({ id: f.id, chat_channel_id: f.chat_channel_id })
    .from(f)
    .where(and(chatFile, lt(f.created_at, cut), notExists(orm.select({ x: q`1` }).from(chatAttachmentsTable).where(eq(chatAttachmentsTable.file_id, f.id)))))
    .limit(500);
  const s = chatScheduledTable;
  const waiting = unsent.length
    ? new Set(
        (
          await orm
            .select({ attachments: s.attachments })
            .from(s)
            .where(and(isNotNull(s.attachments), inArray(s.channel_id, [...new Set(unsent.map((u) => u.chat_channel_id!))])))
        ).flatMap((r) => {
          try {
            const ids: unknown = JSON.parse(r.attachments!);
            return Array.isArray(ids) ? ids : [ids];
          } catch (error) {
            // Unreadable: the message cannot go either (it lapses), so its files are not kept for it.
            console.warn("Chat: unreadable attachments of a message sent later", { error });
            return [];
          }
        }),
      )
    : new Set<string>();
  return await purge([...orphans.map((f) => f.id), ...unsent.filter((f) => !waiting.has(f.id)).map((f) => f.id)]);
}

// The media library's chat files (modules/files/media-library.ts): sent files of
// the conversations this person may read, newest first.
export type ChatMediaItem = { id: string; name: string; mime: string; size: number; created_at: string; url: string; channelId: string; messageId: string; kind: "direct" | "channel"; channelName: string | null; general: boolean };
export async function chatMediaItems(user: Identity, workspaceId: string, options: { kindSql?: string; query?: string } = {}): Promise<ChatMediaItem[]> {
  if (!(await chatRole(user, workspaceId))) return [];
  const query = (options.query || "").trim().slice(0, 200);
  // raw: the caller's kindSql fragment and instr() (sql.instr) for the name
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
      // raw: the whole chat_channels row is the ChatChannel chatAccess reads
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

// The chat files of the messages an archive exports (modules/import-export/archive.ts):
// their bytes are read from the uploads.
export async function chatArchiveFiles(messageIds: string[]) {
  if (!messageIds.length) return [];
  // raw: every message of a channel's archive as one JSON list parameter
  return await all<{ message_id: string; id: string; name: string; mime: string; size: number }>(
    `SELECT a.message_id,f.id,f.name,f.mime,f.size FROM chat_attachments a JOIN files f ON f.id=a.file_id WHERE a.message_id IN ${sql.jsonValues()} AND f.page_id IS NULL AND f.chat_channel_id IS NOT NULL AND f.deleted_at IS NULL ORDER BY a.position`,
    JSON.stringify(messageIds),
  );
}
