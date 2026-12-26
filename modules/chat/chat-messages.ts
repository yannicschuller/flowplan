// The chat's messages (#951, modules/chat/chat.ts): writing, editing,
// deleting and reacting, the read state with each person's notification
// level, the notifications of a message and the messages as a reader sees
// them.
//
// Text is Markdown (the editor's subset), rendered by the client as React
// text – never as HTML. References inside it are tokens the server resolves
// per reader (modules/chat/chat-client.ts replaceTokens): <@account> a person,
// <!channel> everyone in the conversation, <#page:id> or <#page:id/record> a
// page or record. A page's title is sent (refs.pages) only to a reader who
// may read it, and not behind a journal PIN, a protection password (#950)
// or end-to-end encryption – so a link never gives away the title of a page
// the reader cannot open.
//
// End-to-end encrypted spaces: a channel message is ciphertext from the
// browser (`cipher`, encrypted with the space key like an encrypted title:
// {"v":keyVersion,"d":base64}); the server never sees, searches or
// summarises its text. The people it mentions come along as a list
// (`mentions`), for the notifications.
//
// Notifications (modules/platform/notification-kinds.ts): a mention is a "mention"
// (subtype chat_mention, also in the inbox), a direct message, a reply in a
// thread one wrote in, or a message in a channel set to "Alle Nachrichten"
// is a "chat" notification (push only by default). Per conversation and
// person (chat_reads.notify): 'all', 'mentions' or 'muted'; channels are
// 'mentions' by default (no notification for ordinary messages), direct
// conversations 'all'.
import type { ChatMessageView } from "@/modules/chat/message-view";
export type { ChatMessageView } from "@/modules/chat/message-view";
import { z } from "zod";
import { and, asc, eq, inArray, isNotNull, like, max, or, sql as q } from "drizzle-orm";
import { all, id, one, run, sql, audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { chatAttachmentsTable } from "@/modules/platform/db-schema/chat-attachments";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { chatMembersTable } from "@/modules/platform/db-schema/chat-members";
import { chatMessagesTable } from "@/modules/platform/db-schema/chat-messages";
import { filesTable } from "@/modules/platform/db-schema/files";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { chatLinksTable } from "./db-schema/chat-links";
import { chatReactionsTable } from "./db-schema/chat-reactions";
import { chatReadsTable } from "./db-schema/chat-reads";
import { pageRole } from "@/modules/workspaces/permissions";
import { encryptedSpace } from "@/modules/auth/e2ee-server";
import { pageShielded } from "@/modules/page-locks/page-locks";
import { notificationOn } from "@/modules/platform/notification-kinds";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationExcerpt, notificationFields } from "@/modules/platform/notification-fields";
import { chatsChanged } from "@/modules/workspaces/workspace-live";
import { announcesCall, channelRules, slowWait, SNOOZE_MAX_MS } from "./chat-rules";
import { CHAT_LIMITS, mentionsOf, refsOfText, replaceTokens } from "./chat-client";
import { userName } from "./chat-refs";
export { readableText, refsOf, userName } from "./chat-refs";
import {
  asUser,
  CHAT_TEXTS,
  EMOJI_ONLY,
  fail,
  mayReadChannel,
  messageLink,
  readers,
  requireChannel,
  requireMessage,
  requirePost,
  slowModeText,
  userIds,
  uuid,
  type ChatAccess,
  type ChatChannel,
  type ChatMessageRow,
  type NotifyLevel,
} from "./chat-access";
import { callToAnnounce, ringForAnnouncement } from "./chat-calls";
import { chatFileAttachable, purgeChatFilesOfMessages } from "./chat-files";
import { noteActive } from "./chat-presence";
import { stopTypingIn } from "./chat-typing";
import { storedCards, type WebhookCard } from "./chat-webhook-format";
import type { Identity, Page } from "@/modules/shared/types";

// ---- Messages ----

// A message's text for a notification line: tokens as words – never a page
// title (the recipient may not be able to read it).
export async function plainExcerpt(text: string) {
  const names = new Map<string, string>();
  for (const ref of refsOfText(text)) if (ref.kind === "user" && !names.has(ref.id)) names.set(ref.id, (await userName(ref.id)) || "?");
  return notificationExcerpt(
    replaceTokens(text, (ref) => (ref.kind === "user" ? `@${names.get(ref.id)}` : ref.kind === "channel" ? "@channel" : "📄")).replace(/[*_`~>#[\]]/g, ""),
  );
}

export const reactionEmoji = z
  .string()
  .max(32)
  .regex(EMOJI_ONLY, "Nur ein Emoji.");
// The ciphertext of an encrypted space's message, shaped like an encrypted
// title (modules/auth/e2ee-server.ts): {"v":keyVersion,"d":base64}, nothing else.
const base64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/);
export const cipherText = z
  .string()
  .max(CHAT_LIMITS.cipher)
  .refine((value) => {
    try {
      const parsed: unknown = JSON.parse(value);
      return z.util.isObject(parsed) && Number.isInteger(parsed.v) && base64.safeParse(parsed.d).success && Object.keys(parsed).length === 2;
    } catch {
      return false;
    }
  }, "Ungültige Eingabe.");
const messageText = z.string().max(CHAT_LIMITS.text);
const content = {
  text: messageText.optional(),
  cipher: cipherText.optional(),
  // Encrypted messages only: whom it mentions (the server cannot read it).
  mentions: userIds(CHAT_LIMITS.mentions).optional(),
  mentionsChannel: z.boolean().optional(),
};
const sendInput = z.object({
  channelId: uuid,
  // A message id chosen by the client (an offline queue sends it again):
  // a repeat answers with the stored message.
  messageId: uuid.optional(),
  ...content,
  threadId: uuid.optional(),
  alsoChannel: z.boolean().optional(),
  attachments: z.array(uuid).max(CHAT_LIMITS.attachments).optional(),
  // The announcement of the conversation's running call the writer is in
  // (modules/chat/chat-calls.ts): it may be empty, and it rings – everyone in a
  // direct conversation, the mentioned people in a channel.
  call: z.boolean().optional(),
});

// What a message stores of its content, checked against the space.
function storedContent(access: ChatAccess, b: { text?: string; cipher?: string; mentions?: string[]; mentionsChannel?: boolean }, attachments: number) {
  if (access.encrypted) {
    if (b.text !== undefined || !b.cipher) fail(400, CHAT_TEXTS.cipherNeeded);
    const mentions = { people: [...new Set((b.mentions || []).map((m) => m.toLowerCase()))], channel: !!b.mentionsChannel };
    return { text: null, cipher: b.cipher!, mentions };
  }
  if (b.cipher !== undefined || b.mentions !== undefined || b.mentionsChannel !== undefined) fail(400, CHAT_TEXTS.plainNeeded);
  const text = (b.text || "").replace(/\r\n?/g, "\n").replace(/[^\t\n\r -\uffff]/g, "").trim();
  if (!text && !attachments) fail(400, CHAT_TEXTS.empty);
  return { text, cipher: null, mentions: mentionsOf(text) };
}
const mentionsJson = (m: { people: string[]; channel: boolean }) => (m.people.length || m.channel ? JSON.stringify([...m.people, ...(m.channel ? ["channel"] : [])]) : null);
const storedMentions = (value: string | null) => {
  try {
    const list: z.JSONType = value ? JSON.parse(value) : [];
    if (!Array.isArray(list)) throw new TypeError("Expected a list of stored mentions");
    return { people: list.filter((v) => v !== "channel"), channel: list.includes("channel") };
  } catch (error) {
    console.warn("Chat: stored mentions unreadable", { error });
    return { people: [], channel: false };
  }
};

// Files of the media library a message shows (no copy, like modules/files/file-links.ts):
// readable for the writer, of this workspace, not of an encrypted space and
// not behind a protection password or a journal PIN. Checked before the
// message is stored, so a refused file stores no message without it.
async function attachableFiles(user: Identity, channel: ChatChannel, fileIds: string[]) {
  const { readableFile } = await import("@/modules/files/file-access");
  const attachable: string[] = [];
  for (const fileId of new Set(fileIds)) {
    // Uploaded into this conversation by the writer, not yet sent
    // (modules/chat/chat-files.ts): shown by this message only.
    const chatFile = await chatFileAttachable(user, channel, fileId);
    if (chatFile === false) fail(400, CHAT_TEXTS.attachment);
    if (chatFile) {
      attachable.push(fileId);
      continue;
    }
    let file: { id: string; page_id: string | null };
    try {
      file = await readableFile(user, fileId);
    } catch {
      return fail(400, CHAT_TEXTS.attachment);
    }
    const owner = await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id);
    if (!owner || owner.workspace_id !== channel.workspace_id || (await encryptedSpace(owner.space_id)) || (await pageShielded(owner.id))) fail(400, CHAT_TEXTS.attachment);
    attachable.push(file.id);
  }
  return attachable;
}

// The channel's rules for a new message (modules/chat/chat-rules.ts): new messages
// and replies by the post rule (threads only: replies for everyone who
// writes there), @channel by its rule, slow mode for all but channel
// admins. A call's announcement follows the call rule instead (it was
// checked when the call started); a message sent later (modules/chat/chat-extras.ts)
// is not slowed down.
export async function requireChannelRules(
  user: Identity,
  channel: ChatChannel,
  access: ChatAccess,
  b: { threadId?: string; alsoChannel?: boolean; call?: boolean },
  mentionsChannel: boolean,
  options: { scheduled?: boolean; now?: number } = {},
) {
  if (channel.kind !== "channel") return;
  const rules = channelRules(channel);
  if (!b.call) {
    if (b.threadId) {
      if (!access.reply) fail(403, rules.post === "admins" ? CHAT_TEXTS.postAdmins : CHAT_TEXTS.postEditors);
      if (b.alsoChannel && !access.also) fail(403, rules.threadsOnly ? CHAT_TEXTS.threadsOnlyAlso : rules.post === "admins" ? CHAT_TEXTS.postAdmins : CHAT_TEXTS.postEditors);
    } else if (!access.top) fail(403, access.reply ? CHAT_TEXTS.threadsOnly : rules.post === "admins" ? CHAT_TEXTS.postAdmins : CHAT_TEXTS.postEditors);
  }
  if (mentionsChannel && !access.channelMention) fail(403, CHAT_TEXTS.channelMention);
  if (!b.call && !options.scheduled && rules.slowMode && !access.channelAdmin) {
    const [last] = await orm
      .select({ at: max(chatMessagesTable.created_at) })
      .from(chatMessagesTable)
      .where(and(eq(chatMessagesTable.channel_id, channel.id), eq(chatMessagesTable.author_id, user.id)));
    const wait = slowWait(rules, { base: true, editor: access.editor, admin: access.channelAdmin }, last?.at == null ? null : Number(last.at), options.now ?? Date.now());
    if (wait > 0) fail(429, slowModeText(wait));
  }
}

export async function sendMessage(user: Identity, input: Parameters<typeof sendInput.parse>[0], options: { scheduled?: boolean } = {}) {
  const b = sendInput.parse(input);
  const { channel, access } = await requireChannel(user, b.channelId);
  await requirePost(user, channel, access);
  if (b.messageId) {
    const known = await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", b.messageId);
    if (known) {
      if (known.channel_id !== channel.id || known.author_id !== user.id) fail(409, CHAT_TEXTS.idTaken);
      return { message: await messageView(user, channel, access, known) };
    }
  }
  let parent: ChatMessageRow | undefined;
  if (b.threadId) {
    parent = await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=? AND channel_id=?", b.threadId, channel.id);
    if (!parent || parent.deleted_at) fail(404, CHAT_TEXTS.messageNotFound);
    if (parent!.thread_id) fail(400, CHAT_TEXTS.threadDepth);
  }
  // A voice room's call is never announced (modules/chat/chat-rules.ts announcesCall).
  if (b.call && !announcesCall(channelRules(channel))) fail(409, CHAT_TEXTS.voiceAnnounce);
  const callId = b.call ? await callToAnnounce(user, channel) : null;
  const stored = storedContent(access, b, (b.attachments?.length || 0) + (callId ? 1 : 0));
  await requireChannelRules(user, channel, access, b, stored.mentions.channel, options);
  const now = Date.now();
  // The next number of the conversation; the row lock (PostgreSQL) or the
  // one writer (SQLite) keeps two messages from taking the same one, and
  // two sends from both attaching the same unsent upload: the files are
  // checked under that lock.
  const c = chatChannelsTable;
  await orm.update(c).set({ last_seq: q`${c.last_seq} + 1`, last_message_at: now }).where(eq(c.id, channel.id));
  const files = b.attachments?.length ? await attachableFiles(user, channel, b.attachments) : [];
  const seq = Number((await orm.select({ last_seq: c.last_seq }).from(c).where(eq(c.id, channel.id)).limit(1))[0]!.last_seq);
  const messageId = b.messageId || id();
  await orm.insert(chatMessagesTable).values({
    id: messageId,
    channel_id: channel.id,
    seq,
    author_id: user.id,
    thread_id: parent?.id ?? null,
    also_channel: parent && b.alsoChannel ? 1 : 0,
    text: stored.text,
    cipher: stored.cipher,
    mentions: mentionsJson(stored.mentions),
    created_at: now,
    call_id: callId,
  });
  if (parent)
    await orm
      .update(chatMessagesTable)
      .set({ reply_count: q`${chatMessagesTable.reply_count} + 1`, last_reply_at: now })
      .where(eq(chatMessagesTable.id, parent.id));
  // Counted for the monitoring (modules/admin/comms-stats.ts): a message, and an
  // active conversation with its first message of the day.
  await (await import("@/modules/admin/comms-stats")).noteChatMessage(channel.last_message_at, now).catch((error) => {
    // The count only feeds the monitoring: the message is stored all the same.
    console.error("Chat message count failed", { channelId: channel.id, error });
  });
  for (const [position, fileId] of files.entries())
    await orm.insert(chatAttachmentsTable).values({ message_id: messageId, file_id: fileId, position }).onConflictDoNothing();
  await markRead(user.id, channel.id, seq);
  const message = (await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", messageId))!;
  await notifyMessage(user, channel, message, stored.mentions, { parent, call: !!callId });
  // The call's announcement rings (modules/chat/chat-calls.ts).
  if (callId) await ringForAnnouncement(user, channel, callId, stored.mentions.people);
  noteActive(user.id);
  // "… schreibt" ends with the message (modules/chat/chat-typing.ts).
  stopTypingIn(user.id, channel.id);
  chatsChanged([channel.id]);
  return { message: await messageView(user, channel, access, message) };
}

// A message of an incoming webhook (#1234, modules/chat/chat-webhooks.ts): no
// author – the webhook's name and emoji instead –, no mentions (its text is
// neutralised, modules/chat/chat-webhook-format.ts) and none of the channel's rules
// for people (a channel admin made the webhook; its own rate limit holds).
// It notifies who wants every message of the channel, as any message does.
export async function postWebhookMessage(
  channel: ChatChannel,
  post: { webhookId: string; name: string; icon: string | null; text: string; cards: WebhookCard[]; summary: string },
  now = Date.now(),
) {
  await run("UPDATE chat_channels SET last_seq=last_seq+1,last_message_at=? WHERE id=?", now, channel.id);
  const seq = Number((await one<{ last_seq: number }>("SELECT last_seq FROM chat_channels WHERE id=?", channel.id))!.last_seq);
  const messageId = id();
  await run(
    "INSERT INTO chat_messages(id,channel_id,seq,author_id,thread_id,also_channel,text,cipher,mentions,created_at,webhook_id,webhook_name,webhook_icon,webhook_cards) VALUES(?,?,?,NULL,NULL,0,?,NULL,NULL,?,?,?,?,?)",
    messageId,
    channel.id,
    seq,
    post.text,
    now,
    post.webhookId,
    post.name,
    post.icon,
    post.cards.length ? JSON.stringify(post.cards) : null,
  );
  await (await import("@/modules/admin/comms-stats")).noteChatMessage(channel.last_message_at, now).catch((error) => {
    // The count only feeds the monitoring: the message is stored all the same.
    console.error("Chat message count failed", { channelId: channel.id, error });
  });
  const message = (await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", messageId))!;
  await notifyMessage({ id: "", name: post.name }, channel, message, { people: [], channel: false }, { excerpt: post.summary });
  chatsChanged([channel.id]);
  return messageId;
}

// Own messages stay editable for good; an edit notifies only who it newly
// mentions.
const editMessageInput = z.object({ messageId: uuid, ...content });
export async function editMessage(user: Identity, input: Parameters<typeof editMessageInput.parse>[0]) {
  const b = editMessageInput.parse(input);
  const { message, channel, access } = await requireMessage(user, b.messageId);
  if (message.author_id !== user.id) fail(403, CHAT_TEXTS.notOwn);
  if (message.deleted_at) fail(409, CHAT_TEXTS.deleted);
  await requirePost(user, channel, access);
  const hasFiles = (await orm.select({ x: q`1` }).from(chatAttachmentsTable).where(eq(chatAttachmentsTable.message_id, message.id)).limit(1)).length > 0;
  const stored = storedContent(access, b, hasFiles ? 1 : 0);
  const before = storedMentions(message.mentions);
  if (stored.mentions.channel && !before.channel && channel.kind === "channel" && !access.channelMention) fail(403, CHAT_TEXTS.channelMention);
  await orm
    .update(chatMessagesTable)
    .set({ text: stored.text, cipher: stored.cipher, mentions: mentionsJson(stored.mentions), edited_at: Date.now() })
    .where(eq(chatMessagesTable.id, message.id));
  const fresh = { people: stored.mentions.people.filter((p) => !before.people.includes(p)), channel: stored.mentions.channel && !before.channel };
  const updated = (await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", message.id))!;
  await notifyMessage(user, channel, updated, fresh, { edit: true });
  chatsChanged([channel.id]);
  return { message: await messageView(user, channel, access, updated) };
}

// Deleting: one's own messages always, others' by who manages the space.
// The place stays ("Diese Nachricht wurde gelöscht"), the text, reactions,
// attachments and notifications go; its thread stays.
const deleteMessageInput = z.object({ messageId: uuid });
export async function deleteMessage(user: Identity, input: Parameters<typeof deleteMessageInput.parse>[0]) {
  const b = deleteMessageInput.parse(input);
  const { message, channel, access } = await requireMessage(user, b.messageId);
  if (message.deleted_at) return { ok: true };
  const own = message.author_id === user.id && user.apiScope !== "read";
  // A webhook's message (modules/chat/chat-webhooks.ts): also channel admins, who manage the webhooks.
  if (!own && !access.admin && !(message.webhook_id && access.channelAdmin)) fail(403, CHAT_TEXTS.noDelete);
  // Files uploaded into the conversation go with their message (modules/chat/chat-files.ts).
  await purgeChatFilesOfMessages([message.id]);
  await orm.update(chatMessagesTable).set({ text: null, cipher: null, mentions: null, deleted_at: Date.now() }).where(eq(chatMessagesTable.id, message.id));
  await orm.delete(chatReactionsTable).where(eq(chatReactionsTable.message_id, message.id));
  await orm.delete(chatAttachmentsTable).where(eq(chatAttachmentsTable.message_id, message.id));
  await orm.delete(chatLinksTable).where(eq(chatLinksTable.message_id, message.id));
  await orm.delete(notificationsTable).where(eq(notificationsTable.link, messageLink(channel.id, message.id)));
  if (!own) await audit(user.id, "chat.delete.other", channel.id, message.id);
  chatsChanged([channel.id]);
  return { ok: true };
}

const reactToMessageInput = z.object({ messageId: uuid, emoji: reactionEmoji, on: z.boolean().default(true) });
export async function reactToMessage(user: Identity, input: Parameters<typeof reactToMessageInput.parse>[0]) {
  const b = reactToMessageInput.parse(input);
  const { message, channel, access } = await requireMessage(user, b.messageId);
  if (message.deleted_at) fail(409, CHAT_TEXTS.deleted);
  await requirePost(user, channel, access);
  const r = chatReactionsTable;
  if (b.on) await orm.insert(r).values({ message_id: message.id, user_id: user.id, emoji: b.emoji, created_at: Date.now() }).onConflictDoNothing();
  else await orm.delete(r).where(and(eq(r.message_id, message.id), eq(r.user_id, user.id), eq(r.emoji, b.emoji)));
  chatsChanged([channel.id]);
  return { reactions: (await reactionsOf(user, [message.id])).get(message.id) || [] };
}

// ---- Read state and notification level ----

async function markRead(userId: string, channelId: string, seq: number) {
  // raw: sql.greatest is dialect SQL (MAX on SQLite, greatest on PostgreSQL)
  await run(
    `INSERT INTO chat_reads(channel_id,user_id,read_seq,updated_at) VALUES(?,?,?,?) ON CONFLICT(channel_id,user_id) DO UPDATE SET read_seq=${sql.greatest("chat_reads.read_seq", "excluded.read_seq")},updated_at=excluded.updated_at`,
    channelId,
    userId,
    seq,
    Date.now(),
  );
}
const readChannelInput = z.object({ channelId: uuid, seq: z.number().int().min(0).optional() });
export async function readChannel(user: Identity, input: Parameters<typeof readChannelInput.parse>[0]) {
  const b = readChannelInput.parse(input);
  const { channel } = await requireChannel(user, b.channelId);
  await markRead(user.id, channel.id, Math.min(b.seq ?? channel.last_seq, channel.last_seq));
  if (!user.apiScope) noteActive(user.id);
  return { unread: await unreadOf(user.id, channel) };
}
export const defaultLevel = (channel: Pick<ChatChannel, "kind">): NotifyLevel => (channel.kind === "direct" ? "all" : "mentions");
// chat.notify: the level (null: the default), or with `mutedUntil` muted
// for a while (a snooze, at most SNOOZE_MAX_MS; null ends it) – the level
// stays and applies again afterwards.
const setNotifyLevelInput = z
  .object({ channelId: uuid, level: z.enum(["all", "mentions", "muted"]).nullable().optional(), mutedUntil: z.number().int().nullable().optional() })
  .refine((v) => v.level !== undefined || v.mutedUntil !== undefined, "Ungültige Eingabe.");
export async function setNotifyLevel(user: Identity, input: Parameters<typeof setNotifyLevelInput.parse>[0], now = Date.now()) {
  const b = setNotifyLevelInput.parse(input);
  const { channel } = await requireChannel(user, b.channelId);
  if (b.mutedUntil != null && (b.mutedUntil <= now || b.mutedUntil > now + SNOOZE_MAX_MS)) fail(400, CHAT_TEXTS.snooze);
  const r = chatReadsTable;
  const mine = and(eq(r.channel_id, channel.id), eq(r.user_id, user.id));
  await orm.insert(r).values({ channel_id: channel.id, user_id: user.id, read_seq: 0, updated_at: now }).onConflictDoNothing({ target: [r.channel_id, r.user_id] });
  if (b.level !== undefined) await orm.update(r).set({ notify: b.level, updated_at: now }).where(mine);
  if (b.mutedUntil !== undefined) await orm.update(r).set({ muted_until: b.mutedUntil, updated_at: now }).where(mine);
  const row = (await orm.select({ notify: q<NotifyLevel | null>`${r.notify}`, muted_until: r.muted_until }).from(r).where(mine).limit(1))[0]!;
  return { notify: row.notify ?? defaultLevel(channel), own: row.notify !== null, mutedUntil: snoozedUntil(row, now) };
}
// The level that holds now (a snooze mutes), and whether the person left
// the public channel.
async function levelOf(userId: string, channel: ChatChannel, now = Date.now()): Promise<{ level: NotifyLevel; left: boolean }> {
  const row = (await readStates(userId, [channel.id])).get(channel.id);
  return { level: snoozedUntil(row, now) !== null ? "muted" : (row?.notify ?? defaultLevel(channel)), left: leftPublic(row, channel) };
}
// Muted for a while until then (a snooze; null: not now).
export const snoozedUntil = (row: { muted_until: number | null } | undefined, now = Date.now()) =>
  row?.muted_until != null && Number(row.muted_until) > now ? Number(row.muted_until) : null;
// The person left the public channel (a private one or a direct conversation is left by leaving its members).
export const leftPublic = (row: { left_at: number | null } | undefined, channel: Pick<ChatChannel, "kind" | "private">) =>
  row?.left_at != null && channel.kind === "channel" && !channel.private;
// A person's read state and notification level, by conversation (none stored: no entry).
export type ReadState = { notify: NotifyLevel | null; muted_until: number | null; left_at: number | null };
export async function readStates(userId: string, channelIds: string[]): Promise<Map<string, ReadState>> {
  // raw: any number of ids as one JSON list parameter
  const rows = await all<ReadState & { channel_id: string }>(
    `SELECT channel_id,notify,muted_until,left_at FROM chat_reads WHERE user_id=? AND channel_id IN ${sql.jsonValues()}`,
    userId,
    JSON.stringify(channelIds),
  );
  return new Map(rows.map(({ channel_id, ...state }) => [channel_id, state]));
}
// Messages one did not write after what one read: in the channel itself
// (replies only when also sent to the channel), not deleted. An entry for
// every conversation asked for. Counted up to `last_seq` of the row given,
// never to what came since: the person's access was checked for that row,
// and the messages shown beside the count end there. In a subquery per
// conversation, so that both databases read only that stretch of messages
// (joined and grouped, PostgreSQL reads every message of an unread channel);
// both counts as one text, so that it is read once.
type ReadUpTo = Pick<ChatChannel, "id" | "last_seq">;
export async function unreadCounts(userId: string, channels: ReadUpTo[]): Promise<Map<string, { messages: number; mentions: number }>> {
  const counts = new Map(channels.map(({ id }) => [id, { messages: 0, mentions: 0 }]));
  // raw: a subquery per conversation, and any number of them as one JSON list parameter
  const rows = await all<{ id: string; counted: string }>(
    `WITH asked(item) AS ${sql.jsonValues()}, c AS (SELECT ${sql.jsonText("item", "$.id")} id,CAST(${sql.jsonText("item", "$.seq")} AS BIGINT) last_seq FROM asked)
     SELECT c.id,(SELECT COUNT(*) || ':' || COUNT(CASE WHEN m.mentions LIKE ? OR m.mentions LIKE '%"channel"%' THEN 1 END) FROM chat_messages m
       WHERE m.channel_id=c.id AND m.seq>COALESCE(r.read_seq,0) AND m.seq<=c.last_seq AND (m.thread_id IS NULL OR m.also_channel=1) AND m.deleted_at IS NULL AND (m.author_id IS NULL OR m.author_id<>?)) counted
     FROM c LEFT JOIN chat_reads r ON r.channel_id=c.id AND r.user_id=? WHERE c.last_seq>COALESCE(r.read_seq,0)`,
    JSON.stringify(channels.map(({ id, last_seq }) => ({ id, seq: Number(last_seq) }))),
    `%"${userId}"%`,
    userId,
    userId,
  );
  for (const row of rows) {
    const [messages, mentions] = row.counted.split(":").map(Number);
    counts.set(row.id, { messages, mentions });
  }
  return counts;
}
export const unreadOf = async (userId: string, channel: ReadUpTo) => (await unreadCounts(userId, [channel])).get(channel.id)!;

// ---- Notifications ----

export async function forgetNotifications(channelId: string) {
  await orm.delete(notificationsTable).where(like(notificationsTable.link, `#chat/${channelId}/%`));
}
async function channelLabel(channel: ChatChannel) {
  // An encrypted name stays unread by the server: no label.
  if (channel.kind === "direct" || channel.name_cipher) return null;
  return channel.general ? "Allgemein" : channel.name;
}
// Who a notification names: a person, or a webhook (no id, its name).
type MessageAuthor = Pick<Identity, "id" | "name">;
async function notify(recipient: string, kind: "mention" | "chat", body: string, actor: MessageAuthor, subtype: "chat_mention" | "chat_message", channel: ChatChannel, message: ChatMessageRow, excerpt: string | null) {
  const label = await channelLabel(channel);
  const fields = notificationFields({ actorId: actor.id, subtype, params: { actor: actor.name, ...(!!label && { channel: `#${label}` }) }, excerpt });
  if (kind === "chat") {
    // Push only unless the person wants these in the inbox too (the study
    // reminder's way, modules/study/study-reminders.ts).
    // raw: notificationOn() builds SQL text with ? placeholders, and the column list of the
    // notification fields comes from notifications (NOTIFICATION_FIELDS)
    const reach = await one<{ inbox: number | string; push: number | string }>(
      `SELECT CASE WHEN ${notificationOn("inbox", "?", "'chat'")} THEN 1 ELSE 0 END inbox,CASE WHEN ${notificationOn("push", "?", "'chat'")} THEN 1 ELSE 0 END push`,
      recipient,
      recipient,
    );
    const inbox = !!Number(reach?.inbox),
      push = !!Number(reach?.push);
    if (!inbox && !push) return;
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,link,push_only,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'chat',?,?,${NOTIFICATION_FIELD_VALUES})`,
      id(),
      recipient,
      body,
      messageLink(channel.id, message.id),
      inbox ? null : 1,
      ...fields,
    );
    return;
  }
  await run(
    `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'mention',?,${NOTIFICATION_FIELD_VALUES})`,
    id(),
    recipient,
    body,
    messageLink(channel.id, message.id),
    ...fields,
  );
}
// Who hears of a message, each once: the people it mentions (and with
// @channel everyone who may read the conversation) unless muted; direct
// conversations and channels set to "all" for every message; the earlier
// writers of a thread for its replies. Never the writer, never anyone who
// may not read the conversation.
async function notifyMessage(
  user: MessageAuthor,
  channel: ChatChannel,
  message: ChatMessageRow,
  mentions: { people: string[]; channel: boolean },
  options: { parent?: ChatMessageRow; edit?: boolean; call?: boolean; excerpt?: string },
) {
  const excerpt = options.excerpt !== undefined ? notificationExcerpt(options.excerpt) : message.text ? await plainExcerpt(message.text) : null;
  const label = await channelLabel(channel);
  // End-to-end encrypted: the notification says no more than that there is
  // a new message (no channel, no thread, no text).
  const secret = !!message.cipher;
  const told = new Set<string>([user.id]);
  const may = async (person: string) => !told.has(person) && (await mayReadChannel(asUser(person), channel));
  // Personal mentions reach also who left a public channel; @channel not.
  const mentioned = [...mentions.people];
  const personal = new Set(mentioned);
  if (mentions.channel && channel.kind === "channel") mentioned.push(...(await readers(channel)));
  for (const person of mentioned) {
    if (!(await may(person))) continue;
    told.add(person);
    const { level, left } = await levelOf(person, channel);
    if (level === "muted" || (left && !personal.has(person))) continue;
    await notify(person, "mention", secret ? "Neue Nachricht" : label ? `${user.name} hat dich in „#${label}“ erwähnt` : `${user.name} hat dich im Chat erwähnt`, user, "chat_mention", channel, message, excerpt);
  }
  if (options.edit) return;
  // Every message: direct conversations and channels set to "all".
  const everyMessage =
    channel.kind === "direct"
      ? (await orm.select({ user_id: chatMembersTable.user_id }).from(chatMembersTable).where(eq(chatMembersTable.channel_id, channel.id))).map((r) => r.user_id)
      : (await orm.select({ user_id: chatReadsTable.user_id }).from(chatReadsTable).where(and(eq(chatReadsTable.channel_id, channel.id), eq(chatReadsTable.notify, "all")))).map((r) => r.user_id);
  const parent = options.parent;
  const m = chatMessagesTable;
  const parentWriters = parent
    ? (
        await orm
          .selectDistinct({ author_id: m.author_id })
          .from(m)
          .where(and(or(eq(m.id, parent.id), eq(m.thread_id, parent.id)), isNotNull(m.author_id)))
      ).map((r) => r.author_id!)
    : [];
  for (const person of [...everyMessage, ...parentWriters]) {
    if (!(await may(person))) continue;
    told.add(person);
    const { level, left } = await levelOf(person, channel);
    const thread = parentWriters.includes(person) && !everyMessage.includes(person);
    if (level === "muted" || left || (level === "mentions" && !thread)) continue;
    const body = options.call
      ? `${user.name} hat einen Anruf gestartet`
      : secret
      ? "Neue Nachricht"
      : thread
      ? `${user.name} hat in einem Thread geantwortet`
      : channel.kind === "direct"
        ? `${user.name} hat dir eine Nachricht geschrieben`
        : `${user.name} hat in „#${label}“ geschrieben`;
    await notify(person, "chat", body, user, "chat_message", channel, message, excerpt);
  }
}

async function reactionsOf(user: Identity, ids: string[]) {
  const out = new Map<string, { emoji: string; count: number; mine: boolean }[]>();
  if (!ids.length) return out;
  const reactions = chatReactionsTable;
  for (const r of await orm
    .select({ message_id: reactions.message_id, emoji: reactions.emoji, user_id: reactions.user_id })
    .from(reactions)
    .where(inArray(reactions.message_id, ids))
    .orderBy(asc(reactions.created_at), asc(reactions.user_id))) {
    const list = out.get(r.message_id) ?? out.set(r.message_id, []).get(r.message_id)!;
    const entry = list.find((e) => e.emoji === r.emoji) ?? list[list.push({ emoji: r.emoji, count: 0, mine: false }) - 1];
    entry.count++;
    if (r.user_id === user.id) entry.mine = true;
  }
  return out;
}
export async function messageViews(user: Identity, channel: ChatChannel, access: ChatAccess, rows: ChatMessageRow[]): Promise<ChatMessageView[]> {
  const ids = rows.map((r) => r.id);
  const reactions = await reactionsOf(user, ids);
  const a = chatAttachmentsTable;
  const f = filesTable;
  const files = ids.length
    ? await orm
        .select({ message_id: a.message_id, id: f.id, name: f.name, mime: f.mime, size: f.size, deleted_at: f.deleted_at })
        .from(a)
        .innerJoin(f, eq(f.id, a.file_id))
        .where(inArray(a.message_id, ids))
        .orderBy(asc(a.position))
    : [];
  const clips = await (await import("@/modules/calls/clips")).clipIds(files.filter((f) => (f.mime || "").startsWith("video/")).map((f) => f.id));
  const l = chatLinksTable;
  const links = ids.length
    ? await orm.select({ message_id: l.message_id, page_id: l.page_id, row_id: l.row_id }).from(l).where(inArray(l.message_id, ids)).orderBy(asc(l.created_at))
    : [];
  const readable = new Map<string, boolean>();
  const mayOpen = async (pageId: string) => {
    if (!readable.has(pageId)) {
      const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
      readable.set(pageId, !!page && !page.deleted_at && !!(await pageRole(user, page)));
    }
    return readable.get(pageId)!;
  };
  const names = new Map<string, string>();
  const nameOf = async (userId: string) => {
    if (!names.has(userId)) names.set(userId, (await userName(userId)) || "Gelöschtes Konto");
    return names.get(userId)!;
  };
  const out: ChatMessageView[] = [];
  for (const m of rows) {
    const mine = !!m.author_id && m.author_id === user.id;
    const shownLinks: ChatMessageView["links"] = [];
    for (const l of links.filter((l) => l.message_id === m.id)) if (await mayOpen(l.page_id)) shownLinks.push({ pageId: l.page_id, rowId: l.row_id });
    out.push({
      id: m.id,
      channelId: m.channel_id,
      seq: Number(m.seq),
      author: m.author_id ? { id: m.author_id, name: await nameOf(m.author_id) } : null,
      text: m.deleted_at ? null : m.text,
      cipher: m.deleted_at ? null : m.cipher,
      threadId: m.thread_id,
      alsoChannel: !!m.also_channel,
      replyCount: Number(m.reply_count),
      lastReplyAt: m.last_reply_at === null ? null : Number(m.last_reply_at),
      createdAt: Number(m.created_at),
      editedAt: m.edited_at === null ? null : Number(m.edited_at),
      deleted: !!m.deleted_at,
      reactions: reactions.get(m.id) || [],
      attachments: files
        .filter((f) => f.message_id === m.id && !f.deleted_at)
        .map((f) => ({ id: f.id, name: f.name || "Datei", mime: f.mime || "application/octet-stream", size: Number(f.size || 0), url: `/api/files/${f.id}`, ...(clips.has(f.id) && { clip: true as const }) })),
      links: shownLinks,
      mayEdit: mine && !m.deleted_at && access.post,
      mayDelete: !m.deleted_at && ((mine && user.apiScope !== "read") || access.admin || (!!m.webhook_id && access.channelAdmin)),
      ...(!!m.call_id && !m.deleted_at && { callId: m.call_id }),
      ...(!m.author_id && !!m.import_author && { importedAuthor: m.import_author }),
      ...(!!m.webhook_name && { webhook: { name: m.webhook_name, icon: m.webhook_icon ?? null, cards: m.deleted_at ? [] : storedCards(m.webhook_cards) } }),
    });
  }
  return out;
}
const messageView = async (user: Identity, channel: ChatChannel, access: ChatAccess, row: ChatMessageRow) => (await messageViews(user, channel, access, [row]))[0];

// What a message refers to (modules/chat/chat-refs.ts, re-exported
// below) and its text as plain words live with the references.
