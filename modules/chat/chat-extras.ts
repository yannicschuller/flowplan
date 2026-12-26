// The chat's extras (#951, schema 171, modules/platform/db.ts migrateChatExtras): pinned
// messages, messages sent later, "Später erinnern" and read receipts in
// direct conversations. Every command checks the conversation as chat.send
// does (modules/chat/chat-access.ts requireChannel): only who may read it, writing only
// who may post there.
//
//   chat.pin       {messageId, on}          pin to the conversation (who may post; at most PIN_MAX)
//   chat.schedule  {channelId, sendAt, …}   a message as chat.send takes it, sent at sendAt
//                                           (one minute to a year ahead) as its writer – if they
//                                           still may post then; else it lapses
//   chat.schedule.cancel {id}               one's own, before it went
//   chat.remind    {messageId, at}          a notification about the message at `at` (inbox and push)
//   chat.receipts  {on}                     read receipts in direct conversations: off, this person
//                                           neither shows nor sees them
// GET /api/chat/scheduled?channel=          one's own messages waiting there
import { z } from "zod";
import { and, asc, count, desc, eq, isNotNull, isNull, lte } from "drizzle-orm";
import { all, id, one, run, sql, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { chatMessagesTable } from "@/modules/platform/db-schema/chat-messages";
import { usersTable } from "@/modules/platform/db-schema/users";
import { chatRemindersTable } from "./db-schema/chat-reminders";
import { chatScheduledTable } from "./db-schema/chat-scheduled";
import { asUser, CHAT_TEXTS, fail, mayReadChannel, messageLink, requireChannel, uuid, type ChatChannel } from "./chat-access";
import { cipherText, requireChannelRules, sendMessage } from "./chat-messages";
import { CHAT_LIMITS, mentionsOf } from "./chat-client";
import { sweepChatFiles } from "./chat-files";
import { chatsChanged } from "@/modules/workspaces/workspace-live";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import type { Identity } from "@/modules/shared/types";

export const PIN_MAX = 50;
export const SCHEDULED_MAX = 100;
export const REMINDERS_MAX = 200;
const YEAR = 366 * 86_400_000;

async function messageOf(user: Identity, messageId: string) {
  const m = chatMessagesTable;
  const [message] = await orm.select({ id: m.id, channel_id: m.channel_id, thread_id: m.thread_id, deleted_at: m.deleted_at }).from(m).where(eq(m.id, messageId)).limit(1);
  if (!message) fail(404, CHAT_TEXTS.messageNotFound);
  const found = await requireChannel(user, message!.channel_id);
  return { message: message!, ...found };
}

// ---- Pins ----

export async function pinnedIds(channelId: string) {
  const m = chatMessagesTable;
  return (
    await orm
      .select({ id: m.id })
      .from(m)
      .where(and(eq(m.channel_id, channelId), isNotNull(m.pinned_at), isNull(m.deleted_at)))
      .orderBy(desc(m.pinned_at))
      .limit(PIN_MAX)
  ).map((r) => r.id);
}
const pinMessageInput = z.object({ messageId: uuid, on: z.boolean().default(true) });
export async function pinMessage(user: Identity, input: Parameters<typeof pinMessageInput.parse>[0]) {
  const b = pinMessageInput.parse(input);
  const { message, channel, access } = await messageOf(user, b.messageId);
  if (!access.post || channel.archived_at) fail(403, CHAT_TEXTS.noPost);
  if (message.deleted_at) fail(409, CHAT_TEXTS.deleted);
  if (b.on) {
    if ((await pinnedIds(channel.id)).length >= PIN_MAX) fail(409, `Höchstens ${PIN_MAX} angeheftete Nachrichten je Unterhaltung.`);
    await orm
      .update(chatMessagesTable)
      .set({ pinned_at: Date.now(), pinned_by: user.id })
      .where(and(eq(chatMessagesTable.id, message.id), isNull(chatMessagesTable.pinned_at)));
  } else await orm.update(chatMessagesTable).set({ pinned_at: null, pinned_by: null }).where(eq(chatMessagesTable.id, message.id));
  chatsChanged([channel.id]);
  return { pinned: await pinnedIds(channel.id) };
}

// ---- Sending later ----

const scheduleInput = z.object({
  channelId: uuid,
  sendAt: z.number().int(),
  text: z.string().max(CHAT_LIMITS.text).optional(),
  cipher: cipherText.optional(),
  mentions: z.array(uuid).max(CHAT_LIMITS.mentions).optional(),
  mentionsChannel: z.boolean().optional(),
  threadId: uuid.optional(),
  alsoChannel: z.boolean().optional(),
  attachments: z.array(uuid).max(CHAT_LIMITS.attachments).optional(),
});
export async function scheduleMessage(user: Identity, input: Parameters<typeof scheduleInput.parse>[0], now = Date.now()) {
  const b = scheduleInput.parse(input);
  const { channel, access } = await requireChannel(user, b.channelId);
  if (!access.post || channel.archived_at) fail(403, CHAT_TEXTS.noPost);
  if (b.sendAt < now + 30_000 || b.sendAt > now + YEAR) fail(400, "Wähle einen Zeitpunkt zwischen einer Minute und einem Jahr ab jetzt.");
  if (access.encrypted ? !b.cipher || b.text !== undefined : b.cipher !== undefined || (!b.text?.trim() && !b.attachments?.length))
    fail(400, access.encrypted ? CHAT_TEXTS.cipherNeeded : CHAT_TEXTS.empty);
  // The channel's rules as they hold now (modules/chat/chat-rules.ts); checked again
  // when it goes – slow mode only then not.
  await requireChannelRules(user, channel, access, b, access.encrypted ? !!b.mentionsChannel : mentionsOf(b.text ?? "").channel, { scheduled: true });
  const [waiting] = await orm.select({ n: count() }).from(chatScheduledTable).where(eq(chatScheduledTable.user_id, user.id));
  if (Number(waiting?.n ?? 0) >= SCHEDULED_MAX) fail(409, `Höchstens ${SCHEDULED_MAX} geplante Nachrichten.`);
  const scheduledId = id();
  await orm.insert(chatScheduledTable).values({
    id: scheduledId,
    channel_id: channel.id,
    user_id: user.id,
    thread_id: b.threadId ?? null,
    also_channel: b.alsoChannel ? 1 : 0,
    text: b.text ?? null,
    cipher: b.cipher ?? null,
    mentions: access.encrypted ? JSON.stringify({ people: b.mentions ?? [], channel: !!b.mentionsChannel }) : null,
    attachments: b.attachments?.length ? JSON.stringify(b.attachments) : null,
    send_at: b.sendAt,
    created_at: now,
  });
  return { id: scheduledId, sendAt: b.sendAt };
}
const cancelScheduledInput = z.object({ id: uuid });
export async function cancelScheduled(user: Identity, input: Parameters<typeof cancelScheduledInput.parse>[0]) {
  const b = cancelScheduledInput.parse(input);
  const removed = await changes(orm.delete(chatScheduledTable).where(and(eq(chatScheduledTable.id, b.id), eq(chatScheduledTable.user_id, user.id))));
  if (!removed) fail(404, "Nicht gefunden.");
  return { ok: true };
}
export async function scheduledMessages(user: Identity, channelId: string) {
  const { channel } = await requireChannel(user, channelId);
  const s = chatScheduledTable;
  const rows = await orm
    .select({ id: s.id, text: s.text, cipher: s.cipher, thread_id: s.thread_id, send_at: s.send_at })
    .from(s)
    .where(and(eq(s.user_id, user.id), eq(s.channel_id, channel.id)))
    .orderBy(asc(s.send_at));
  return { scheduled: rows.map((r) => ({ id: r.id, text: r.text, cipher: r.cipher, threadId: r.thread_id, sendAt: Number(r.send_at) })) };
}
// Sends what is due, each as its writer with their rights of now; what
// they may no longer send lapses. Returns how many went.
export async function sendScheduledMessages(now = Date.now()) {
  let sent = 0;
  const s = chatScheduledTable;
  for (const row of await orm
    .select({
      id: s.id,
      channel_id: s.channel_id,
      user_id: s.user_id,
      thread_id: s.thread_id,
      also_channel: s.also_channel,
      text: s.text,
      cipher: s.cipher,
      mentions: s.mentions,
      attachments: s.attachments,
    })
    .from(s)
    .where(lte(s.send_at, now))
    .orderBy(asc(s.send_at))
    .limit(100)) {
    // Taken once, also with several instances.
    if (!(await changes(orm.delete(s).where(eq(s.id, row.id))))) continue;
    // raw: the whole users row is the writer's Identity
    const writer = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", row.user_id);
    if (!writer) continue;
    const stored: unknown = row.mentions ? JSON.parse(row.mentions) : null;
    const mentions = z.util.isObject(stored) ? stored : null;
    // One transaction like a live send (api.ts command): the conversation's
    // row lock covers the file checks through the insert, and a refused file
    // leaves no message behind.
    try {
      await transaction(() =>
        sendMessage({ ...writer, groups: [] }, {
          channelId: row.channel_id,
          messageId: row.id,
          ...(row.cipher ? { cipher: row.cipher, mentions: mentions?.people ?? [], mentionsChannel: !!mentions?.channel } : { text: row.text ?? "" }),
          ...(!!row.thread_id && { threadId: row.thread_id, alsoChannel: !!row.also_channel }),
          ...(!!row.attachments && { attachments: JSON.parse(row.attachments) }),
        }, { scheduled: true }),
      );
      sent++;
    } catch (error) {
      // No longer allowed, the thread gone, chat switched off: it lapses.
      console.warn("Chat: a message sent later lapsed", { scheduledId: row.id, channelId: row.channel_id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return sent;
}

// ---- Reminders ----

const remindOfMessageInput = z.object({ messageId: uuid, at: z.number().int() });
export async function remindOfMessage(user: Identity, input: Parameters<typeof remindOfMessageInput.parse>[0], now = Date.now()) {
  const b = remindOfMessageInput.parse(input);
  const { message } = await messageOf(user, b.messageId);
  if (message.deleted_at) fail(409, CHAT_TEXTS.deleted);
  if (b.at < now + 30_000 || b.at > now + YEAR) fail(400, "Wähle einen Zeitpunkt zwischen einer Minute und einem Jahr ab jetzt.");
  const [open] = await orm.select({ n: count() }).from(chatRemindersTable).where(eq(chatRemindersTable.user_id, user.id));
  if (Number(open?.n ?? 0) >= REMINDERS_MAX) fail(409, `Höchstens ${REMINDERS_MAX} offene Erinnerungen.`);
  const reminderId = id();
  await orm.insert(chatRemindersTable).values({ id: reminderId, user_id: user.id, message_id: message.id, at: b.at, created_at: now });
  return { id: reminderId, at: b.at };
}
// Due reminders become notifications (inbox and push) – only while the
// person may still read the message. Returns how many.
export async function fireChatReminders(now = Date.now()) {
  let fired = 0;
  const r_ = chatRemindersTable;
  const m = chatMessagesTable;
  for (const r of await orm
    .select({ id: r_.id, user_id: r_.user_id, message_id: r_.message_id, channel_id: m.channel_id, deleted_at: m.deleted_at, author: usersTable.name })
    .from(r_)
    .innerJoin(m, eq(m.id, r_.message_id))
    .leftJoin(usersTable, eq(usersTable.id, m.author_id))
    .where(lte(r_.at, now))
    .orderBy(asc(r_.at))
    .limit(200)) {
    if (!(await changes(orm.delete(r_).where(eq(r_.id, r.id))))) continue;
    // raw: the whole chat_channels row goes to mayReadChannel as a ChatChannel
    const channel = await one<ChatChannel>("SELECT * FROM chat_channels WHERE id=?", r.channel_id);
    if (r.deleted_at || !channel || !(await mayReadChannel(asUser(r.user_id), channel))) continue;
    const body = r.author ? `Erinnerung: Nachricht von ${r.author}` : "Erinnerung an eine Nachricht";
    // raw: the column list of the notification fields comes from notifications (NOTIFICATION_FIELDS)
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'page_reminder',?,${NOTIFICATION_FIELD_VALUES})`,
      id(),
      r.user_id,
      body,
      messageLink(r.channel_id, r.message_id),
      ...notificationFields({ subtype: "chat_message", params: r.author ? { actor: r.author } : {} }),
    );
    fired++;
  }
  return fired;
}

// ---- Read receipts ----

export async function receiptsOn(userId: string) {
  const [row] = await orm.select({ chat_receipts: usersTable.chat_receipts }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return row?.chat_receipts !== 0;
}
const setReceiptsInput = z.object({ on: z.boolean() });
export async function setReceipts(user: Identity, input: Parameters<typeof setReceiptsInput.parse>[0]) {
  const b = setReceiptsInput.parse(input);
  await orm.update(usersTable).set({ chat_receipts: b.on ? null : 0 }).where(eq(usersTable.id, user.id));
  return { receipts: b.on };
}
// Who of the others in each of these direct conversations read up to which
// message – only for a person who shows receipts themselves (else
// undefined), only of people who do.
export async function readReceipts(userId: string, directIds: string[]): Promise<Map<string, { userId: string; seq: number }[]> | undefined> {
  if (!directIds.length || !(await receiptsOn(userId))) return undefined;
  const receipts = new Map<string, { userId: string; seq: number }[]>(directIds.map((channelId) => [channelId, []]));
  // raw: any number of ids as one JSON list parameter
  const rows = await all<{ channel_id: string; user_id: string; read_seq: number }>(
    `SELECT r.channel_id,r.user_id,r.read_seq FROM chat_reads r JOIN chat_members m ON m.channel_id=r.channel_id AND m.user_id=r.user_id JOIN users u ON u.id=r.user_id
     WHERE r.channel_id IN ${sql.jsonValues()} AND r.user_id<>? AND (u.chat_receipts IS NULL OR u.chat_receipts<>0) ORDER BY r.channel_id,r.user_id`,
    JSON.stringify(directIds),
    userId,
  );
  for (const row of rows) receipts.get(row.channel_id)!.push({ userId: row.user_id, seq: Number(row.read_seq) });
  return receipts;
}

// The worker's round (modules/notifications/page-reminders.ts pageReminderRound): messages
// sent later and reminders that are due, and now and then the sweep of
// chat files.
export async function chatDueRound(now = Date.now()) {
  const sent = await sendScheduledMessages(now);
  const fired = await fireChatReminders(now);
  // Files uploaded into conversations that are gone or were never sent
  // (modules/chat/chat-files.ts) – at most every SWEEP_MS.
  if (now - lastSweep >= SWEEP_MS) {
    lastSweep = now;
    await sweepChatFiles(now);
  }
  return sent + fired;
}
const SWEEP_MS = 10 * 60_000;
let lastSweep = 0;
