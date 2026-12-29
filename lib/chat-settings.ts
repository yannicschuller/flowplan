// A channel's settings (#951, schema 185, lib/db.ts migrateChatSettings):
// the people of a conversation with their channel admins, promoting and
// demoting channel admins, and exporting a conversation's history. The
// settings themselves (name, icon, topic, description, linked page,
// public/private, rules, retention) go through chat.channel.update
// (lib/chat.ts), the rules live in lib/chat-rules.ts.
//
//   GET /api/chat/people?channel=         who is in the conversation – the members of a
//                                         private channel or direct conversation, the
//                                         readers of a public channel who did not leave
//                                         it – and who of them is a channel admin (why)
//   chat.channel.admins {channelId, add?, remove?}
//                                         promote or demote channel admins (channel admins)
//   GET /api/chat/export?channel=&format=md|json
//                                         the history as Markdown or JSON (whoever reads the
//                                         conversation; not of end-to-end encrypted spaces –
//                                         the server cannot read them, 409)
import { z } from "zod";
import { all, audit, one, run, sql } from "./db";
import { HttpError } from "./auth";
import { CHAT_LIMITS, CHAT_TEXTS, chatAccess, readableText, readers, requireChannel, type ChatChannel, type ChatMessageRow } from "./chat";
import { canManageSpace } from "./workspace-lifecycle";
import { cardsPlainText, storedCards } from "./chat-webhook-format";
import { requireModuleIn } from "./workspace-modules";
import { chatsChanged } from "./workspace-live";
import type { Identity, Space } from "./types";

const uuid = z.uuid();
const fail = (status: number, text: string): never => {
  throw new HttpError(status, text);
};
const asUser = (userId: string) => ({ id: userId }) as Identity;
// Messages one export holds at most (the newest are kept when more).
export const EXPORT_MAX = 20_000;

export type ChannelPerson = { id: string; name: string; admin: "space" | "creator" | "promoted" | null };

// Why a person is a channel admin, or null.
async function adminReason(channel: ChatChannel, space: Space | undefined, userId: string, promoted: Set<string>): Promise<ChannelPerson["admin"]> {
  if (channel.kind !== "channel") return null;
  if (space && (await canManageSpace(asUser(userId), space))) return "space";
  if (channel.created_by === userId) return "creator";
  return promoted.has(userId) ? "promoted" : null;
}

export async function channelPeople(user: Identity, channelId: unknown) {
  const { channel } = await requireChannel(user, channelId);
  const space = channel.space_id ? await one<Space>("SELECT * FROM spaces WHERE id=?", channel.space_id) : undefined;
  const ids =
    channel.kind === "direct" || channel.private
      ? (await all<{ user_id: string }>("SELECT user_id FROM chat_members WHERE channel_id=? ORDER BY joined_at,user_id", channel.id)).map((r) => r.user_id)
      : await readers(channel, CHAT_LIMITS.channelMention + 1);
  const left = new Set(
    channel.kind === "channel" && !channel.private
      ? (await all<{ user_id: string }>("SELECT user_id FROM chat_reads WHERE channel_id=? AND left_at IS NOT NULL", channel.id)).map((r) => r.user_id)
      : [],
  );
  const promoted = new Set((await all<{ user_id: string }>("SELECT user_id FROM chat_admins WHERE channel_id=?", channel.id)).map((r) => r.user_id));
  const people: ChannelPerson[] = [];
  for (const person of ids.slice(0, CHAT_LIMITS.channelMention)) {
    if (left.has(person)) continue;
    const name = (await one<{ name: string }>("SELECT name FROM users WHERE id=?", person))?.name ?? "";
    people.push({ id: person, name, admin: await adminReason(channel, space, person, promoted) });
  }
  people.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { people, more: ids.length > CHAT_LIMITS.channelMention };
}

// chat.channel.admins: channel admins promote people who may read the
// channel, and demote promoted ones (who manages the space or created the
// channel stays one).
export async function setChannelAdmins(user: Identity, input: unknown) {
  const b = z.object({ channelId: uuid, add: z.array(uuid).max(50).optional(), remove: z.array(uuid).max(50).optional() }).parse(input);
  const { channel, access } = await requireChannel(user, b.channelId);
  if (channel.kind !== "channel") fail(404, CHAT_TEXTS.notFound);
  await requireModuleIn("chat", channel.workspace_id);
  if (!access.channelAdmin) fail(403, CHAT_TEXTS.channelAdmins);
  for (const person of new Set(b.add || [])) {
    const theirs = await chatAccess(asUser(person), channel);
    const active = await one("SELECT 1 FROM users WHERE id=? AND disabled=0", person);
    if (!theirs.read || !active) fail(400, CHAT_TEXTS.adminTarget);
    await run("INSERT INTO chat_admins(channel_id,user_id,added_by,added_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", channel.id, person, user.id, Date.now());
    await audit(user.id, "chat.channel.admin.add", channel.id, person);
  }
  for (const person of new Set(b.remove || [])) {
    if ((await run("DELETE FROM chat_admins WHERE channel_id=? AND user_id=?", channel.id, person)).changes) await audit(user.id, "chat.channel.admin.remove", channel.id, person);
  }
  chatsChanged([channel.id]);
  return await channelPeople(user, channel.id);
}

// ---- Export ----

type ExportMessage = {
  id: string;
  seq: number;
  author: string | null;
  authorId: string | null;
  text: string;
  createdAt: string;
  editedAt?: string;
  threadId: string | null;
  alsoChannel: boolean;
  files: { id: string; name: string; mime: string; size: number }[];
  reactions: { emoji: string; count: number }[];
};

const iso = (ms: number) => new Date(ms).toISOString();
const stamp = (ms: number) => iso(ms).slice(0, 16).replace("T", " ") + " UTC";
// A file name of the channel's name: letters, digits and dashes.
export const exportFileName = (title: string, format: "md" | "json", now = Date.now()) =>
  `${(title.normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "chat").toLowerCase()}-${iso(now).slice(0, 10)}.${format}`;

// The history as this reader may see it: deleted messages left out,
// references resolved for them (a page's title only when they may read it),
// thread replies after their message. Markdown or JSON.
export async function exportChannel(user: Identity, channelId: unknown, format: "md" | "json", now = Date.now()) {
  const { channel, access } = await requireChannel(user, channelId);
  if (access.encrypted || channel.name_cipher) fail(409, CHAT_TEXTS.exportEncrypted);
  const rows = (
    await all<ChatMessageRow & { author: string | null }>(
      "SELECT m.*,COALESCE(u.name,m.import_author,m.webhook_name) author FROM chat_messages m LEFT JOIN users u ON u.id=m.author_id WHERE m.channel_id=? AND m.deleted_at IS NULL AND m.cipher IS NULL ORDER BY m.seq DESC LIMIT ?",
      channel.id,
      EXPORT_MAX + 1,
    )
  ).reverse();
  const truncated = rows.length > EXPORT_MAX;
  const kept = truncated ? rows.slice(1) : rows;
  const ids = JSON.stringify(kept.map((m) => m.id));
  const files = kept.length
    ? await all<{ message_id: string; id: string; name: string; mime: string; size: number }>(
        `SELECT a.message_id,f.id,f.name,f.mime,f.size FROM chat_attachments a JOIN files f ON f.id=a.file_id WHERE a.message_id IN ${sql.jsonValues()} AND f.deleted_at IS NULL ORDER BY a.position`,
        ids,
      )
    : [];
  const reactions = kept.length
    ? await all<{ message_id: string; emoji: string; n: number | string }>(
        `SELECT message_id,emoji,COUNT(*) n FROM chat_reactions WHERE message_id IN ${sql.jsonValues()} GROUP BY message_id,emoji ORDER BY message_id,MIN(created_at)`,
        ids,
      )
    : [];
  const messages: ExportMessage[] = [];
  for (const m of kept)
    messages.push({
      id: m.id,
      seq: Number(m.seq),
      author: m.author ?? null,
      authorId: m.author_id,
      // A webhook's cards (lib/chat-webhook-format.ts) as plain text after it.
      text: [m.text ? await readableText(user, channel.workspace_id, m.text) : "", cardsPlainText(storedCards(m.webhook_cards))].filter(Boolean).join("\n\n"),
      createdAt: iso(Number(m.created_at)),
      ...(m.edited_at ? { editedAt: iso(Number(m.edited_at)) } : {}),
      threadId: m.thread_id,
      alsoChannel: !!m.also_channel,
      files: files.filter((f) => f.message_id === m.id).map((f) => ({ id: f.id, name: f.name || "file", mime: f.mime || "application/octet-stream", size: Number(f.size || 0) })),
      reactions: reactions.filter((r) => r.message_id === m.id).map((r) => ({ emoji: r.emoji, count: Number(r.n) })),
    });
  const members =
    channel.kind === "direct" ? (await all<{ name: string }>("SELECT u.name FROM chat_members c JOIN users u ON u.id=c.user_id WHERE c.channel_id=? ORDER BY lower(u.name)", channel.id)).map((r) => r.name) : [];
  const title = channel.kind === "direct" ? members.join(", ") : channel.general ? "Allgemein" : (channel.name ?? "");
  const head = {
    id: channel.id,
    kind: channel.kind,
    name: channel.kind === "direct" ? null : channel.general ? null : channel.name,
    general: !!channel.general,
    spaceId: channel.space_id,
    private: !!channel.private,
    topic: channel.topic,
    description: channel.description ?? null,
    ...(channel.kind === "direct" ? { members } : {}),
  };
  const fileName = exportFileName(title, format, now);
  if (format === "json")
    return { fileName, type: "application/json; charset=utf-8", body: JSON.stringify({ format: "flowplan-chat-export-1", exportedAt: iso(now), truncated, channel: head, messages }, null, 2) };
  // Markdown: the conversation's messages in order, each thread's replies
  // as a quote under its message.
  const lines: string[] = [`# ${channel.kind === "direct" ? title : `#${title}`}`, ""];
  if (channel.topic) lines.push(`_${channel.topic}_`, "");
  if (channel.description) lines.push(channel.description, "");
  lines.push(`<!-- Flowplan · ${iso(now)}${truncated ? ` · the newest ${EXPORT_MAX}` : ""} -->`, "");
  const replies = new Map<string, ExportMessage[]>();
  for (const m of messages) if (m.threadId) replies.set(m.threadId, [...(replies.get(m.threadId) ?? []), m]);
  const block = (m: ExportMessage, quote: boolean) => {
    const out = [`**${m.author ?? "?"}** · ${stamp(Date.parse(m.createdAt))}${m.editedAt ? " (edited)" : ""}`];
    if (m.text) out.push(...m.text.split("\n"));
    for (const f of m.files) out.push(`📎 ${f.name}`);
    if (m.reactions.length) out.push(m.reactions.map((r) => `${r.emoji} ${r.count}`).join("  "));
    return (quote ? out.map((l) => (l ? `> ${l}` : ">")) : out).join("\n");
  };
  const shown = new Set<string>();
  for (const m of messages) {
    if (m.threadId && !m.alsoChannel && messages.some((p) => p.id === m.threadId)) continue;
    if (shown.has(m.id)) continue;
    shown.add(m.id);
    lines.push(block(m, false), "");
    for (const r of replies.get(m.id) ?? []) lines.push(block(r, true), "");
  }
  return { fileName, type: "text/markdown; charset=utf-8", body: lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n" };
}
