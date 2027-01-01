// The chat's extras (#951, schema 171, lib/db.ts migrateChatExtras): pinned
// messages, messages sent later, "Später erinnern" and read receipts in
// direct conversations. Every command checks the conversation as chat.send
// does (lib/chat.ts requireChannel): only who may read it, writing only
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
import { all, id, one, run, sql } from "./db";
import { HttpError } from "./auth";
import { CHAT_LIMITS, requireChannel, requireChannelRules, sendMessage, textMentions, type ChatChannel } from "./chat";
import { chatsChanged } from "./workspace-live";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";
import type { Identity } from "./types";

export const PIN_MAX = 50;
export const SCHEDULED_MAX = 100;
export const REMINDERS_MAX = 200;
const YEAR = 366 * 86_400_000;
const uuid = z.uuid();
const fail = (status: number, text: string): never => {
  throw new HttpError(status, text);
};

async function messageOf(user: Identity, messageId: string) {
  const message = await one<{ id: string; channel_id: string; thread_id: string | null; deleted_at: number | null }>(
    "SELECT id,channel_id,thread_id,deleted_at FROM chat_messages WHERE id=?",
    messageId,
  );
  if (!message) fail(404, "Nachricht nicht gefunden.");
  const found = await requireChannel(user, message!.channel_id);
  return { message: message!, ...found };
}

// ---- Pins ----

export async function pinnedIds(channelId: string) {
  return (await all<{ id: string }>("SELECT id FROM chat_messages WHERE channel_id=? AND pinned_at IS NOT NULL AND deleted_at IS NULL ORDER BY pinned_at DESC LIMIT ?", channelId, PIN_MAX)).map(
    (r) => r.id,
  );
}
export async function pinMessage(user: Identity, input: unknown) {
  const b = z.object({ messageId: uuid, on: z.boolean().default(true) }).parse(input);
  const { message, channel, access } = await messageOf(user, b.messageId);
  if (!access.post || channel.archived_at) fail(403, "Du darfst in dieser Unterhaltung nicht schreiben.");
  if (message.deleted_at) fail(409, "Diese Nachricht wurde gelöscht.");
  if (b.on) {
    if ((await pinnedIds(channel.id)).length >= PIN_MAX) fail(409, `Höchstens ${PIN_MAX} angeheftete Nachrichten je Unterhaltung.`);
    await run("UPDATE chat_messages SET pinned_at=?,pinned_by=? WHERE id=? AND pinned_at IS NULL", Date.now(), user.id, message.id);
  } else await run("UPDATE chat_messages SET pinned_at=NULL,pinned_by=NULL WHERE id=?", message.id);
  chatsChanged([channel.id]);
  return { pinned: await pinnedIds(channel.id) };
}

// ---- Sending later ----

const scheduleInput = z.object({
  channelId: uuid,
  // The id it is sent under, as in chat.send. Encrypted text is bound to it
  // (lib/e2ee.ts encryptChat): under another one nobody can read it.
  messageId: uuid.optional(),
  sendAt: z.number().int(),
  text: z.string().max(CHAT_LIMITS.text).optional(),
  cipher: z.string().max(CHAT_LIMITS.cipher).optional(),
  mentions: z.array(uuid).max(CHAT_LIMITS.mentions).optional(),
  mentionsChannel: z.boolean().optional(),
  threadId: uuid.optional(),
  alsoChannel: z.boolean().optional(),
  attachments: z.array(uuid).max(CHAT_LIMITS.attachments).optional(),
});
export async function scheduleMessage(user: Identity, input: unknown, now = Date.now()) {
  const b = scheduleInput.parse(input);
  const { channel, access } = await requireChannel(user, b.channelId);
  if (!access.post || channel.archived_at) fail(403, "Du darfst in dieser Unterhaltung nicht schreiben.");
  if (b.sendAt < now + 30_000 || b.sendAt > now + YEAR) fail(400, "Wähle einen Zeitpunkt zwischen einer Minute und einem Jahr ab jetzt.");
  if (access.encrypted ? !b.cipher || b.text !== undefined : b.cipher !== undefined || (!b.text?.trim() && !b.attachments?.length))
    fail(400, access.encrypted ? "In verschlüsselten Bereichen sind Nachrichten verschlüsselt." : "Die Nachricht ist leer.");
  // A tab from before the server's update: better said than unreadable.
  if (access.encrypted && !b.messageId) fail(400, "Diese Seite ist älter als der Server. Lade sie neu und plane die Nachricht noch einmal.");
  if (b.messageId && (await one("SELECT id FROM chat_scheduled WHERE id=? UNION SELECT id FROM chat_messages WHERE id=?", b.messageId, b.messageId))) fail(409, "Diese Kennung ist bereits vergeben.");
  // The channel's rules as they hold now (lib/chat-rules.ts); checked again
  // when it goes – slow mode only then not.
  await requireChannelRules(user, channel, access, b, access.encrypted ? !!b.mentionsChannel : textMentions(b.text ?? "").channel, { scheduled: true });
  const waiting = await one<{ n: number | string }>("SELECT COUNT(*) n FROM chat_scheduled WHERE user_id=?", user.id);
  if (Number(waiting?.n ?? 0) >= SCHEDULED_MAX) fail(409, `Höchstens ${SCHEDULED_MAX} geplante Nachrichten.`);
  const scheduledId = b.messageId ?? id();
  await run(
    "INSERT INTO chat_scheduled(id,channel_id,user_id,thread_id,also_channel,text,cipher,mentions,attachments,send_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    scheduledId,
    channel.id,
    user.id,
    b.threadId ?? null,
    b.alsoChannel ? 1 : 0,
    b.text ?? null,
    b.cipher ?? null,
    access.encrypted ? JSON.stringify({ people: b.mentions ?? [], channel: !!b.mentionsChannel }) : null,
    b.attachments?.length ? JSON.stringify(b.attachments) : null,
    b.sendAt,
    now,
  );
  return { id: scheduledId, sendAt: b.sendAt };
}
export async function cancelScheduled(user: Identity, input: unknown) {
  const b = z.object({ id: uuid }).parse(input);
  const removed = await run("DELETE FROM chat_scheduled WHERE id=? AND user_id=?", b.id, user.id);
  if (!removed.changes) fail(404, "Nicht gefunden.");
  return { ok: true };
}
export async function scheduledMessages(user: Identity, channelId: string) {
  const { channel } = await requireChannel(user, channelId);
  const rows = await all<{ id: string; text: string | null; cipher: string | null; thread_id: string | null; also_channel: number; mentions: string | null; attachments: string | null; send_at: number }>(
    "SELECT id,text,cipher,thread_id,also_channel,mentions,attachments,send_at FROM chat_scheduled WHERE user_id=? AND channel_id=? ORDER BY send_at",
    user.id,
    channel.id,
  );
  // Everything `chat.schedule` takes: a message taken back can be planned again.
  return {
    scheduled: rows.map((r) => {
      const mentions = r.mentions ? (JSON.parse(r.mentions) as { people: string[]; channel: boolean }) : null;
      return {
        id: r.id,
        text: r.text,
        cipher: r.cipher,
        threadId: r.thread_id,
        alsoChannel: !!r.also_channel,
        ...(mentions ? { mentions: mentions.people, mentionsChannel: mentions.channel } : {}),
        attachments: r.attachments ? (JSON.parse(r.attachments) as string[]) : [],
        sendAt: Number(r.send_at),
      };
    }),
  };
}
// Sends what is due, each as its writer with their rights of now; what
// they may no longer send lapses. Returns how many went.
export async function sendScheduledMessages(now = Date.now()) {
  let sent = 0;
  for (const row of await all<{
    id: string;
    channel_id: string;
    user_id: string;
    thread_id: string | null;
    also_channel: number;
    text: string | null;
    cipher: string | null;
    mentions: string | null;
    attachments: string | null;
  }>("SELECT * FROM chat_scheduled WHERE send_at<=? ORDER BY send_at LIMIT 100", now)) {
    // Taken once, also with several instances.
    if (!(await run("DELETE FROM chat_scheduled WHERE id=?", row.id)).changes) continue;
    const writer = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", row.user_id);
    if (!writer) continue;
    const mentions = row.mentions ? (JSON.parse(row.mentions) as { people: string[]; channel: boolean }) : null;
    try {
      await sendMessage({ ...writer, groups: [] } as Identity, {
        channelId: row.channel_id,
        messageId: row.id,
        ...(row.cipher ? { cipher: row.cipher, mentions: mentions?.people ?? [], mentionsChannel: !!mentions?.channel } : { text: row.text ?? "" }),
        ...(row.thread_id ? { threadId: row.thread_id, alsoChannel: !!row.also_channel } : {}),
        ...(row.attachments ? { attachments: JSON.parse(row.attachments) as string[] } : {}),
      }, { scheduled: true });
      sent++;
    } catch {
      // No longer allowed, the thread gone, chat switched off: it lapses.
    }
  }
  return sent;
}

// ---- Reminders ----

export async function remindOfMessage(user: Identity, input: unknown, now = Date.now()) {
  const b = z.object({ messageId: uuid, at: z.number().int() }).parse(input);
  const { message } = await messageOf(user, b.messageId);
  if (message.deleted_at) fail(409, "Diese Nachricht wurde gelöscht.");
  if (b.at < now + 30_000 || b.at > now + YEAR) fail(400, "Wähle einen Zeitpunkt zwischen einer Minute und einem Jahr ab jetzt.");
  const open = await one<{ n: number | string }>("SELECT COUNT(*) n FROM chat_reminders WHERE user_id=?", user.id);
  if (Number(open?.n ?? 0) >= REMINDERS_MAX) fail(409, `Höchstens ${REMINDERS_MAX} offene Erinnerungen.`);
  const reminderId = id();
  await run("INSERT INTO chat_reminders(id,user_id,message_id,at,created_at) VALUES(?,?,?,?,?)", reminderId, user.id, message.id, b.at, now);
  return { id: reminderId, at: b.at };
}
// Due reminders become notifications (inbox and push) – only while the
// person may still read the message. Returns how many.
export async function fireChatReminders(now = Date.now()) {
  const { mayReadChannel, messageLink } = await import("./chat");
  let fired = 0;
  for (const r of await all<{ id: string; user_id: string; message_id: string; channel_id: string; deleted_at: number | null; author: string | null }>(
    "SELECT r.id,r.user_id,r.message_id,m.channel_id,m.deleted_at,u.name author FROM chat_reminders r JOIN chat_messages m ON m.id=r.message_id LEFT JOIN users u ON u.id=m.author_id WHERE r.at<=? ORDER BY r.at LIMIT 200",
    now,
  )) {
    if (!(await run("DELETE FROM chat_reminders WHERE id=?", r.id)).changes) continue;
    const channel = await one<ChatChannel>("SELECT * FROM chat_channels WHERE id=?", r.channel_id);
    if (r.deleted_at || !channel || !(await mayReadChannel({ id: r.user_id } as Identity, channel))) continue;
    const body = r.author ? `Erinnerung: Nachricht von ${r.author}` : "Erinnerung an eine Nachricht";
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
  return (await one<{ chat_receipts: number | null }>("SELECT chat_receipts FROM users WHERE id=?", userId))?.chat_receipts !== 0;
}
export async function setReceipts(user: Identity, input: unknown) {
  const b = z.object({ on: z.boolean() }).parse(input);
  await run("UPDATE users SET chat_receipts=? WHERE id=?", b.on ? null : 0, user.id);
  return { receipts: b.on };
}
// Who of the others in a direct conversation read up to which message –
// only for a person who shows receipts themselves, only of people who do.
export async function readReceipts(userId: string, channel: Pick<ChatChannel, "id" | "kind">) {
  if (channel.kind !== "direct") return undefined;
  const found = await readReceiptsIn(userId, [channel.id]);
  return found && (found.get(channel.id) ?? []);
}
// The same for several direct conversations at once.
export async function readReceiptsIn(userId: string, channelIds: string[]): Promise<Map<string, { userId: string; seq: number }[]> | undefined> {
  if (!(await receiptsOn(userId))) return undefined;
  const rows = await all<{ channel_id: string; user_id: string; read_seq: number }>(
    `SELECT r.channel_id,r.user_id,r.read_seq FROM chat_reads r JOIN chat_members m ON m.channel_id=r.channel_id AND m.user_id=r.user_id JOIN users u ON u.id=r.user_id WHERE r.channel_id IN ${sql.jsonValues()} AND r.user_id<>? AND (u.chat_receipts IS NULL OR u.chat_receipts<>0)`,
    JSON.stringify(channelIds),
    userId,
  );
  const out = new Map<string, { userId: string; seq: number }[]>();
  for (const r of rows) out.set(r.channel_id, [...(out.get(r.channel_id) ?? []), { userId: r.user_id, seq: Number(r.read_seq) }]);
  return out;
}

// The worker's round (lib/page-reminders.ts pageReminderRound): messages
// sent later and reminders that are due, and now and then the sweep of
// chat files.
export async function chatDueRound(now = Date.now()) {
  const sent = await sendScheduledMessages(now);
  const fired = await fireChatReminders(now);
  // Files uploaded into conversations that are gone or were never sent
  // (lib/chat-files.ts) – at most every SWEEP_MS.
  if (now - lastSweep >= SWEEP_MS) {
    lastSweep = now;
    await (await import("./chat-files")).sweepChatFiles(now);
  }
  return sent + fired;
}
const SWEEP_MS = 10 * 60_000;
let lastSweep = 0;
