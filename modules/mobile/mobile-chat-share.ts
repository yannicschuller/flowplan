// Sharing into a chat conversation from the apps' share sheets (#955): the
// iOS share extension (and Android's share target) send what another app
// shared – text, a link, images and files – as one message into a
// conversation the person chose. Not with the web view's session and not
// with the device token (which only reads): with the installation's share
// token (Authorization: Bearer fps_…), made at the app's registration from
// the web view's session (modules/mobile/mobile-devices.ts `shareToken: true`), kept
// by the app in the store its extension shares, and good for nothing but
// these two requests:
//
//   GET  /api/mobile/share/conversations   recent conversations to choose
//        from: those the person may write in – no archived ones and no
//        end-to-end encrypted ones (an extension cannot encrypt)
//   POST /api/mobile/share/send   JSON { channelId, messageId, title?,
//        text?, url? } or multipart/form-data with the same fields and up to
//        SHARE_MAX_FILES "file" parts. Idempotent by messageId (the
//        extension retries with the same one).
//
// The rights are those of chat.send and of uploads into a conversation
// (modules/chat/chat-messages.ts, modules/chat/chat-files.ts), checked on every request with the
// person's session behind the installation; it ends with that session or
// the installation. Rate limited per person.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { requireAllowed } from "@/modules/platform/action-limits";
import { eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { chatMessagesTable } from "@/modules/platform/db-schema/chat-messages";
import { membersTable } from "@/modules/platform/db-schema/members";
import { mobileDevicesTable } from "@/modules/platform/db-schema/mobile-devices";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { sessionIdentity } from "@/modules/calls/app-tokens";
import { incomingDir } from "@/modules/files/multipart-stream";
import { uploadsDir } from "@/modules/platform/storage";
import { translate, type Locale } from "@/modules/i18n/i18n";
import type { Identity } from "@/modules/shared/types";

export const SHARE_MAX_FILES = 10;
export const SHARE_TEXT_MAX = 8000;
export const SHARE_LIST_MAX = 40;
// Shares per person: a share sheet is used by hand.
export const SHARE_LIMIT = { max: 30, windowMs: 10 * 60_000 };

const TOKEN = /^Bearer\s+(fps_[A-Za-z0-9_-]{40})$/;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

// The person behind a share token while their session lasts; null otherwise.
export async function shareUser(authorization: string | null, now = Date.now()): Promise<Identity | null> {
  const match = authorization?.trim().match(TOKEN);
  if (!match) return null;
  const d = mobileDevicesTable;
  const [device] = await orm
    .select({ user_id: d.user_id, session_token: d.session_token })
    .from(d)
    .where(eq(d.share_token_hash, digest(match[1])))
    .limit(1);
  return device ? await sessionIdentity(device.user_id, device.session_token, now) : null;
}

export type ShareConversation = {
  id: string;
  kind: "channel" | "direct";
  title: string;
  workspaceId: string;
  workspace: string;
  lastMessageAt: number | null;
};

// The conversations to offer, the most recently used first.
export async function shareConversations(user: Identity, locale: Locale): Promise<{ conversations: ShareConversation[] }> {
  const say = translate(locale);
  const { listChannels } = await import("@/modules/chat/chat");
  const w = workspacesTable,
    m = membersTable;
  const workspaces = await orm
    .select({ id: w.id, name: w.name })
    .from(m)
    .innerJoin(w, eq(w.id, m.workspace_id))
    .where(eq(m.user_id, user.id))
    .orderBy(sql`lower(${w.name})`)
    .limit(20);
  const list: ShareConversation[] = [];
  for (const workspace of workspaces) {
    let answer: Awaited<ReturnType<typeof listChannels>>;
    try {
      answer = await listChannels(user, workspace.id);
    } catch {
      continue;
    }
    if (!answer.enabled) continue;
    for (const c of [...answer.direct, ...answer.channels]) {
      if (!c.mayPost || c.archived || c.encrypted || c.nameCipher) continue;
      let title = "";
      if (c.kind === "channel") title = c.name?.trim() ? `# ${c.name.trim()}` : c.general ? `# ${say("Allgemein", "General")}` : "";
      else {
        const others = (c.members ?? []).filter((m) => m.id !== user.id).map((m) => m.name.trim()).filter(Boolean);
        title = others.length ? others.slice(0, 4).join(", ") + (others.length > 4 ? " …" : "") : say("Du", "You");
      }
      if (!title) continue;
      list.push({ id: c.id, kind: c.kind, title: title.slice(0, 120), workspaceId: workspace.id, workspace: workspace.name.slice(0, 80), lastMessageAt: c.lastMessageAt });
    }
  }
  list.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));
  return { conversations: list.slice(0, SHARE_LIST_MAX) };
}

const shareInput = z.object({
  channelId: z.uuid(),
  messageId: z.uuid(),
  title: z.string().max(500).optional(),
  text: z.string().max(SHARE_TEXT_MAX).optional(),
  url: z.string().max(2000).optional(),
});

// Title, text and link as one message; a link already in the text is not
// repeated (as the app's own share, src/chat-share.ts).
export function shareText(input: { title?: string; text?: string; url?: string }) {
  const url = input.url?.trim() && /^https?:\/\//i.test(input.url.trim()) ? input.url.trim() : "";
  const parts = [input.title, input.text].map((p) => (p ?? "").trim()).filter(Boolean);
  if (url && !input.text?.includes(url)) parts.push(url);
  return parts.join("\n\n").slice(0, SHARE_TEXT_MAX);
}

export type ShareFile = { name: string; type: string; bytes: Buffer };

// Sends the share. A repeat with the same messageId answers with the
// message already sent (and stores no files again).
export async function shareToChat(user: Identity, input: Parameters<typeof shareInput.parse>[0], files: ShareFile[] = []) {
  const b = shareInput.parse(input);
  if (files.length > SHARE_MAX_FILES) throw new HttpError(400, "Höchstens 10 Dateien.");
  const { sendMessage } = await import("@/modules/chat/chat-messages");
  const [known] = await orm
    .select({ channel_id: chatMessagesTable.channel_id, author_id: chatMessagesTable.author_id })
    .from(chatMessagesTable)
    .where(eq(chatMessagesTable.id, b.messageId))
    .limit(1);
  if (known && known.channel_id === b.channelId && known.author_id === user.id) return await sendMessage(user, { channelId: b.channelId, messageId: b.messageId });
  requireAllowed(`chat-share:${user.id}`, SHARE_LIMIT.max, SHARE_LIMIT.windowMs);
  const text = shareText(b);
  if (!text && !files.length) throw new HttpError(400, "Die Nachricht ist leer.");
  // The rights first (chatUploadTarget, then chat.send): a conversation
  // that refuses gets no file.
  const attachments: string[] = [];
  if (files.length) {
    const { chatUploadTarget, storeChatUpload } = await import("@/modules/chat/chat-files");
    const channel = await chatUploadTarget(user, b.channelId);
    const dir = incomingDir(uploadsDir());
    mkdirSync(dir, { recursive: true });
    for (const file of files) {
      const path = resolve(dir, `share-${randomUUID()}`);
      writeFileSync(path, file.bytes);
      try {
        const stored = await storeChatUpload(user, channel, { name: file.name || "file", type: file.type, path, size: file.bytes.length, head: file.bytes.subarray(0, 64 * 1024) });
        attachments.push(stored.id);
      } finally {
        rmSync(path, { force: true });
      }
    }
  }
  return await sendMessage(user, { channelId: b.channelId, messageId: b.messageId, ...(!!text && { text }), ...(!!attachments.length && { attachments }) });
}
