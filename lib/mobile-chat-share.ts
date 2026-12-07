// Sharing into a chat conversation from the apps' share sheets (#955): the
// iOS share extension (and Android's share target) send what another app
// shared – text, a link, images and files – as one message into a
// conversation the person chose. Not with the web view's session and not
// with the device token (which only reads): with the installation's share
// token (Authorization: Bearer fps_…), made at the app's registration from
// the web view's session (lib/mobile-devices.ts `shareToken: true`), kept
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
// (lib/chat.ts, lib/chat-files.ts), checked on every request with the
// person's session behind the installation; it ends with that session or
// the installation. Rate limited per person.
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { HttpError } from "./auth";
import { requireAllowed } from "./action-limits";
import { all, one } from "./db";
import { sessionIdentity } from "./calls/app-tokens";
import { incomingDir } from "./multipart-stream";
import { uploadsDir } from "./storage";
import { translate, type Locale } from "./i18n";
import type { Identity } from "./types";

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
  const device = await one<{ user_id: string; session_token: string }>(
    "SELECT user_id,session_token FROM mobile_devices WHERE share_token_hash=?",
    digest(match[1]),
  );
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
  const { listChannels } = await import("./chat");
  const workspaces = await all<{ id: string; name: string }>(
    "SELECT w.id,w.name FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY lower(w.name) LIMIT 20",
    user.id,
  );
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
export async function shareToChat(user: Identity, input: unknown, files: ShareFile[] = []) {
  const b = shareInput.parse(input);
  if (files.length > SHARE_MAX_FILES) throw new HttpError(400, "Höchstens 10 Dateien.");
  const { sendMessage, requireChannel } = await import("./chat");
  const known = await one<{ channel_id: string; author_id: string }>("SELECT channel_id,author_id FROM chat_messages WHERE id=?", b.messageId);
  if (known && known.channel_id === b.channelId && known.author_id === user.id) return await sendMessage(user, { channelId: b.channelId, messageId: b.messageId });
  requireAllowed(`chat-share:${user.id}`, SHARE_LIMIT.max, SHARE_LIMIT.windowMs);
  const text = shareText(b);
  if (!text && !files.length) throw new HttpError(400, "Die Nachricht ist leer.");
  // The rights first: a conversation that refuses gets no file.
  await requireChannel(user, b.channelId);
  const attachments: string[] = [];
  if (files.length) {
    const { chatUploadTarget, storeChatUpload } = await import("./chat-files");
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
  return await sendMessage(user, { channelId: b.channelId, messageId: b.messageId, ...(text ? { text } : {}), ...(attachments.length ? { attachments } : {}) });
}
