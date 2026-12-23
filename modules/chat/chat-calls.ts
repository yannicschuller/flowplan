// Calls in the chat (#951 with #952): a channel or a direct conversation is
// a call's context, like a page (modules/calls/rights.ts). Loaded when a call of
// a conversation is first asked about (contextAccess, the live signal).
//
//   Rights   whoever may read the conversation takes part; who may post
//            there speaks ("speak"), the others listen ("listen") – the
//            chat's own rules (modules/chat/chat-access.ts chatAccess). Who starts a call
//            follows the channel's call rule (everyone, editors, nobody –
//            modules/chat/chat-rules.ts); joining a running one does not. Chat and calls both
//            switched on for the workspace; never in an archived one.
//   Who hears of it  the live signal's "calls" part only to who may read the
//            conversation (registerCallReaders).
//   Ringing  starting a call posts its announcement in the conversation
//            (chat.send with call: true, modules/chat/chat-messages.ts). A direct conversation
//            rings everyone in it; a channel only shows the notice, and
//            rings just the people the announcement mentions (@channel
//            rings nobody). POST /api/calls/ring refuses channels.
//   Push     a ring reaches the apps as a push of its own (subtype
//            "call_ring", marked as a call so the app can show a call
//            screen later, #955) – never for someone who does not want to
//            be disturbed now (modules/chat/chat-presence.ts).
import { HttpError } from "@/modules/platform/http-error";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { id, one, run } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { callsTable } from "@/modules/platform/db-schema/calls";
import { chatMembersTable } from "@/modules/platform/db-schema/chat-members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { registerCallContext, type ContextAccess } from "@/modules/calls/call-context-registry";
import { registerCallRingHook, ringInCall } from "@/modules/calls/store";
import { registerCallReaders } from "@/modules/workspaces/workspace-live";
import { notificationOn } from "@/modules/platform/notification-kinds";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { CHAT_TEXTS, chatEnabled, chatLinkReadable, readableChats, requireChannel, type ChatChannel } from "./chat-access";
import { chatHash, parseChatHash } from "./chat-client";
import type { Identity } from "@/modules/shared/types";
// The call log of conversations and their missed calls (its ring hook).
import "@/modules/calls/history";

export const CHAT_CALL_TEXTS = {
  chatOff: "Der Chat ist in diesem Arbeitsbereich ausgeschaltet.",
  archived: CHAT_TEXTS.archived,
  wrongKind: CHAT_TEXTS.notFound,
  notInCall: "Du bist in keinem laufenden Anruf dieser Unterhaltung.",
} as const;

async function conversationAccess(kind: "channel" | "direct", user: Identity, channelId: string): Promise<ContextAccess> {
  const { channel, access } = await requireChannel(user, channelId);
  if (channel.kind !== kind) throw new HttpError(404, CHAT_CALL_TEXTS.wrongKind);
  if (!(await chatEnabled(channel.workspace_id))) throw new HttpError(403, CHAT_CALL_TEXTS.chatOff);
  if (channel.archived_at) throw new HttpError(409, CHAT_CALL_TEXTS.archived);
  // A token never calls (modules/calls/store.ts refuses it): posting rights speak.
  // Starting one follows the channel's call rule (modules/chat/chat-rules.ts).
  return { right: access.post ? "speak" : "listen", start: access.call, workspaceId: channel.workspace_id, title: channel.kind === "direct" || channel.name_cipher ? "" : (channel.name ?? "") };
}
registerCallContext("channel", (user, channelId) => conversationAccess("channel", user, channelId));
registerCallContext("direct", (user, channelId) => conversationAccess("direct", user, channelId));

const readers = (user: Identity, ids: string[], workspaceId: string) => readableChats(user, workspaceId, ids);
registerCallReaders("channel", readers);
registerCallReaders("direct", readers);

// Who is in a voice room's call now (schema 187, modules/chat/chat-rules.ts): the
// sidebar lists them under the channel – accounts and guests, ordered by
// when they joined. Empty when nobody is (the call then has ended; the
// room stays joinable). At most 50.
export const VOICE_PEOPLE_MAX = 50;
export async function voiceRoomPeople(channelId: string): Promise<{ id: string; name: string }[]> {
  const [call] = await orm
    .select({ id: callsTable.id })
    .from(callsTable)
    .where(and(eq(callsTable.context_kind, "channel"), eq(callsTable.context_id, channelId)))
    .limit(1);
  if (!call) return [];
  const m = callMembersTable;
  const members = await orm
    .select({ id: usersTable.id, name: usersTable.name, joined_at: m.joined_at })
    .from(m)
    .innerJoin(usersTable, eq(usersTable.id, m.user_id))
    .where(eq(m.call_id, call.id))
    .orderBy(asc(m.joined_at), asc(usersTable.id))
    .limit(VOICE_PEOPLE_MAX);
  const { extraParticipants } = await import("@/modules/calls/extras");
  // Without the guests the room still lists its accounts.
  const extras = await extraParticipants(call.id).catch((error) => {
    console.error("Chat voice room: guests unreadable", { callId: call.id, error });
    return [];
  });
  const guests = extras.map((g) => ({ id: g.id, name: g.name, joined_at: g.joinedAt }));
  return [...members, ...guests]
    .sort((a, b) => Number(a.joined_at) - Number(b.joined_at))
    .slice(0, VOICE_PEOPLE_MAX)
    .map((p) => ({ id: p.id, name: p.name }));
}

// The running call of the conversation `user` is in (the one a message
// announces), or a 409.
export async function callToAnnounce(user: Identity, channel: Pick<ChatChannel, "id" | "kind">) {
  const [row] = await orm
    .select({ id: callsTable.id })
    .from(callsTable)
    .innerJoin(callMembersTable, and(eq(callMembersTable.call_id, callsTable.id), eq(callMembersTable.user_id, user.id)))
    .where(and(eq(callsTable.context_kind, channel.kind), eq(callsTable.context_id, channel.id)))
    .limit(1);
  if (!row) throw new HttpError(409, CHAT_CALL_TEXTS.notInCall);
  return row.id;
}

// Who the announcement rings: everyone in a direct conversation, the
// mentioned people in a channel. Pure (tests/chat-calls.test.ts).
export function ringTargets(kind: "channel" | "direct", members: string[], mentioned: string[], self: string) {
  return [...new Set(kind === "direct" ? members : mentioned)].filter((p) => p !== self);
}
export async function ringForAnnouncement(user: Identity, channel: Pick<ChatChannel, "id" | "kind">, callId: string, mentioned: string[]) {
  const members =
    channel.kind === "direct" ? (await orm.select({ user_id: chatMembersTable.user_id }).from(chatMembersTable).where(eq(chatMembersTable.channel_id, channel.id))).map((r) => r.user_id) : [];
  const targets = ringTargets(channel.kind, members, mentioned, user.id).slice(0, 50);
  if (!targets.length) return { rung: 0 };
  return await ringInCall(user, callId, targets);
}

// The push of a ring: a notification of its own, push only (never in the
// inbox), leading to the conversation. Not for people silenced now.
registerCallRingHook("chat", async (ring) => {
  if (ring.context.kind !== "channel" && ring.context.kind !== "direct") return;
  const quiet = new Set(ring.quiet);
  for (const person of ring.to) {
    if (quiet.has(person)) continue;
    // raw: notificationOn() builds SQL text with ? placeholders, and the column list of the
    // notification fields comes from notifications (NOTIFICATION_FIELDS)
    const push = await one<{ n: number | string }>(`SELECT CASE WHEN ${notificationOn("push", "?", "'chat'")} THEN 1 ELSE 0 END n`, person);
    if (!Number(push?.n)) continue;
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,link,push_only,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'chat',?,1,${NOTIFICATION_FIELD_VALUES})`,
      id(),
      person,
      `${ring.by.name} ruft dich an`,
      `#${chatHash(ring.context.id)}`,
      ...notificationFields({ actorId: ring.by.id, subtype: "call_ring", params: { actor: ring.by.name } }),
    );
  }
});

// What a ring's push tells the app (#955) besides its text: the call, its
// context and who rings – so the app can show the incoming call screen
// (CallKit, Android's call notification) and join the right call without
// opening the conversation first. null when the call is over.
// The conversation a ring's link (#chat/<conversation>, never a message) names.
const ringChannel = (link: string) => {
  const place = link.startsWith("#") ? parseChatHash(link) : null;
  return place && !place.messageId ? place.channelId : null;
};
export async function ringPushData(link: string | null, actor: string | null) {
  const channelId = link ? ringChannel(link) : null;
  if (!channelId) return null;
  const [call] = await orm
    .select({ id: callsTable.id, context_kind: callsTable.context_kind })
    .from(callsTable)
    .where(and(eq(callsTable.context_id, channelId), inArray(callsTable.context_kind, ["channel", "direct"])))
    .limit(1);
  if (!call) return null;
  return { type: "call" as const, call: call.id, context: `${call.context_kind}:${channelId}`, by: (actor ?? "").slice(0, 100) };
}

// Whether a ring's push may still go: the call runs and the person may
// still take part (modules/notifications/push.ts).
export async function ringStillOn(userId: string, link: string) {
  const channelId = ringChannel(link);
  if (!channelId) return false;
  const [call] = await orm
    .select({ id: callsTable.id })
    .from(callsTable)
    .where(and(eq(callsTable.context_id, channelId), inArray(callsTable.context_kind, ["channel", "direct"])))
    .limit(1);
  if (!call) return false;
  const [inCall] = await orm
    .select({ x: sql`1` })
    .from(callMembersTable)
    .where(and(eq(callMembersTable.call_id, call.id), eq(callMembersTable.user_id, userId)))
    .limit(1);
  if (inCall) return false;
  return await chatLinkReadable(userId, link);
}
