// "Olga schreibt …" in the chat (#951): who is writing in a conversation or
// one of its threads right now.
//
// The workspace's live channel only goes from the server to the tab, so the
// writing tab says it with a command: chat.typing {channelId, threadId?, on}
// – at most every TYPING_EVERY_MS while the person types, and once with
// on:false when they send, clear the field or leave it
// (modules/chat/chat-typing-client.ts). The server keeps it in memory only (never in
// the database), for TYPING_TTL_MS after the last word, and passes it on over
// the live channel ("typing", modules/workspaces/workspace-live.ts) to the people who may
// read the conversation – never to the writer, and nothing but the ids: no
// text, also not in end-to-end encrypted spaces. In cluster mode the signal
// travels with the workspace's bus message, and every instance keeps what it
// hears (GET /api/chat/typing answers on any).
//
// Who: whoever may post in the conversation (the same rights as chat.send).
// "Anzeigen, wenn ich schreibe" (chat.showTyping, users.chat_typing, on by
// default): off, the person's typing is never passed on. Each person is
// heard at most TYPING_PER_MINUTE times a minute; more is dropped quietly.
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { chatMessagesTable } from "@/modules/platform/db-schema/chat-messages";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { onRemoteTyping, typingChanged, type TypingSignal } from "@/modules/workspaces/workspace-live";
import { CHAT_TEXTS, requireChannel, uuid } from "./chat-access";
import { TYPING_TTL_MS } from "./chat-typing-client";
import type { Identity } from "@/modules/shared/types";

export const TYPING_PER_MINUTE = 40;
// The same person and place again within this: kept, not passed on again.
const QUIET_MS = 1_500;

type Entry = { chat: string; thread: string | null; user: string; until: number; told: number };
const runtime: typeof globalThis & { flowplanChatTyping?: Map<string, Entry>; flowplanChatTypingBus?: boolean } = globalThis;
const typing = (runtime.flowplanChatTyping ??= new Map<string, Entry>());
const keyOf = (chat: string, thread: string | null, user: string) => `${chat}|${thread ?? ""}|${user}`;

function sweep(now: number) {
  for (const [key, entry] of typing) if (entry.until <= now) typing.delete(key);
}
function listen() {
  if (runtime.flowplanChatTypingBus) return;
  runtime.flowplanChatTypingBus = true;
  // What another instance heard (modules/workspaces/workspace-live.ts passes it on).
  onRemoteTyping((signal) => remember(signal, Date.now()));
}
function remember(signal: Pick<TypingSignal, "chat" | "thread" | "user" | "stop">, now: number) {
  const key = keyOf(signal.chat, signal.thread, signal.user);
  if (signal.stop) return typing.delete(key);
  const before = typing.get(key);
  typing.set(key, { chat: signal.chat, thread: signal.thread, user: signal.user, until: now + TYPING_TTL_MS, told: before?.told ?? 0 });
  if (typing.size > 20_000) sweep(now);
  return true;
}

// The state, pure enough for the tests: whether this word is passed on.
// A start is passed on when it is new or the last one is older than
// QUIET_MS; a stop only when the person was writing there.
export function noteTyping(signal: { chat: string; thread: string | null; user: string; on: boolean }, now = Date.now()): boolean {
  listen();
  const key = keyOf(signal.chat, signal.thread, signal.user);
  const before = typing.get(key);
  if (!signal.on) {
    if (!before) return false;
    typing.delete(key);
    return before.until > now;
  }
  const fresh = !before || before.until <= now;
  remember({ ...signal, stop: false }, now);
  const entry = typing.get(key)!;
  if (!fresh && now - entry.told < QUIET_MS) return false;
  entry.told = now;
  return true;
}
// Who writes in a conversation now (each place once).
export function typingIn(chat: string, now = Date.now()): { userId: string; threadId: string | null }[] {
  listen();
  const out: { userId: string; threadId: string | null }[] = [];
  for (const entry of typing.values()) if (entry.chat === chat && entry.until > now) out.push({ userId: entry.user, threadId: entry.thread });
  return out;
}
// A message went out: its writer no longer writes in that conversation.
export function stopTypingIn(userId: string, chat: string, now = Date.now()) {
  const stops: TypingSignal[] = [];
  for (const [key, entry] of typing)
    if (entry.chat === chat && entry.user === userId) {
      typing.delete(key);
      if (entry.until > now) stops.push({ chat, thread: entry.thread, user: userId, at: now, stop: true });
    }
  typingChanged(stops);
}
// Tests: forget everything.
export function resetTyping() {
  typing.clear();
}

// "Anzeigen, wenn ich schreibe": on unless switched off.
export async function typingShown(userId: string) {
  const [row] = await orm.select({ chat_typing: usersTable.chat_typing }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return row?.chat_typing !== 0;
}
// chat.showTyping {on}
const setTypingShownInput = z.object({ on: z.boolean() });
export async function setTypingShown(user: Identity, input: Parameters<typeof setTypingShownInput.parse>[0]) {
  const b = setTypingShownInput.parse(input);
  await orm.update(usersTable).set({ chat_typing: b.on ? null : 0 }).where(eq(usersTable.id, user.id));
  // Off: what the others see of it now ends at once.
  if (!b.on)
    for (const entry of typing.values()) if (entry.user === user.id) stopTypingIn(user.id, entry.chat);
  return { showTyping: b.on };
}

// chat.typing {channelId, threadId?, on}: the person writes (or stopped) in
// the conversation, or in the thread of `threadId`. Answers whether it was
// passed on.
const setTypingInput = z.object({ channelId: uuid, threadId: uuid.nullable().optional(), on: z.boolean() });
export async function setTyping(user: Identity, input: Parameters<typeof setTypingInput.parse>[0], now = Date.now()) {
  const b = setTypingInput.parse(input);
  const { channel, access } = await requireChannel(user, b.channelId);
  if (!access.post) throw new HttpError(403, CHAT_TEXTS.noPost);
  const thread = b.threadId ?? null;
  const m = chatMessagesTable;
  if (
    thread &&
    !(await orm.select({ x: sql`1` }).from(m).where(and(eq(m.id, thread), eq(m.channel_id, channel.id), isNull(m.thread_id), isNull(m.deleted_at))).limit(1)).length
  )
    throw new HttpError(404, CHAT_TEXTS.messageNotFound);
  // Off for this person: nothing goes out (a stop still does – it may have
  // been switched off while writing).
  if (b.on && !(await typingShown(user.id))) return { sent: false };
  if (b.on && !allow(`chat-typing:${user.id}`, TYPING_PER_MINUTE, 60_000, now)) return { sent: false };
  if (!noteTyping({ chat: channel.id, thread, user: user.id, on: b.on }, now)) return { sent: false };
  typingChanged([{ chat: channel.id, thread, user: user.id, at: now, ...(!b.on && { stop: true }) }]);
  return { sent: true };
}

// GET /api/chat/typing?channel=: who writes there now (not oneself) – for a
// tab that opens the conversation while someone writes.
export async function channelTyping(user: Identity, channelId: Parameters<typeof uuid.parse>[0], now = Date.now()) {
  const { channel } = await requireChannel(user, channelId);
  return { typing: typingIn(channel.id, now).filter((t) => t.userId !== user.id) };
}
