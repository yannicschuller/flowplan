// Calls in the chat (#951 with #952): a channel or a direct conversation is
// a call's context, like a page (lib/calls/rights.ts). Loaded when a call of
// a conversation is first asked about (contextAccess, the live signal).
//
//   Rights   whoever may read the conversation takes part; who may post
//            there speaks ("speak"), the others listen ("listen") – the
//            chat's own rules (lib/chat.ts chatAccess). Who starts a call
//            follows the channel's call rule (everyone, editors, nobody –
//            lib/chat-rules.ts); joining a running one does not. Chat and calls both
//            switched on for the workspace; never in an archived one.
//   Who hears of it  the live signal's "calls" part only to who may read the
//            conversation (registerCallReaders).
//   Ringing  starting a call posts its announcement in the conversation
//            (chat.send with call: true, lib/chat.ts). A direct conversation
//            rings everyone in it; a channel only shows the notice, and
//            rings just the people the announcement mentions (@channel
//            rings nobody). POST /api/calls/ring refuses channels.
//   Push     a ring reaches the apps as a push of its own (subtype
//            "call_ring", marked as a call so the app can show a call
//            screen later, #955) – never for someone who does not want to
//            be disturbed now (lib/chat-presence.ts).
import { HttpError } from "./auth";
import { all, id, one, run } from "./db";
import { registerCallContext, type ContextAccess } from "./calls/rights";
import { registerCallRingHook, ringInCall } from "./calls/store";
import { registerCallReaders } from "./workspace-live";
import { notificationOn } from "./notification-kinds";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";
import type { ChatChannel } from "./chat";
import type { Identity } from "./types";
// The call log of conversations and their missed calls (its ring hook).
import "./calls/history";

export const CHAT_CALL_TEXTS = {
  chatOff: "Der Chat ist in diesem Arbeitsbereich ausgeschaltet.",
  archived: "Diese Unterhaltung ist archiviert.",
  wrongKind: "Unterhaltung nicht gefunden.",
  notInCall: "Du bist in keinem laufenden Anruf dieser Unterhaltung.",
} as const;

async function conversationAccess(kind: "channel" | "direct", user: Identity, channelId: string): Promise<ContextAccess> {
  const { chatEnabled, requireChannel } = await import("./chat");
  const { channel, access } = await requireChannel(user, channelId);
  if (channel.kind !== kind) throw new HttpError(404, CHAT_CALL_TEXTS.wrongKind);
  if (!(await chatEnabled(channel.workspace_id))) throw new HttpError(403, CHAT_CALL_TEXTS.chatOff);
  if (channel.archived_at) throw new HttpError(409, CHAT_CALL_TEXTS.archived);
  // A token never calls (lib/calls/store.ts refuses it): posting rights speak.
  // Starting one follows the channel's call rule (lib/chat-rules.ts).
  return { right: access.post ? "speak" : "listen", start: access.call, workspaceId: channel.workspace_id, title: channel.kind === "direct" || channel.name_cipher ? "" : (channel.name ?? "") };
}
registerCallContext("channel", (user, channelId) => conversationAccess("channel", user, channelId));
registerCallContext("direct", (user, channelId) => conversationAccess("direct", user, channelId));

const readers = async (user: Identity, ids: string[], workspaceId: string) => await (await import("./chat")).readableChats(user, workspaceId, ids);
registerCallReaders("channel", readers);
registerCallReaders("direct", readers);

// Who is in a voice room's call now (schema 187, lib/chat-rules.ts): the
// sidebar lists them under the channel – accounts and guests, ordered by
// when they joined. Empty when nobody is (the call then has ended; the
// room stays joinable). At most 50.
export const VOICE_PEOPLE_MAX = 50;
export async function voiceRoomPeople(channelId: string): Promise<{ id: string; name: string }[]> {
  const call = await one<{ id: string }>("SELECT id FROM calls WHERE context_kind='channel' AND context_id=?", channelId);
  if (!call) return [];
  const members = await all<{ id: string; name: string; joined_at: number }>(
    "SELECT u.id,u.name,m.joined_at FROM call_members m JOIN users u ON u.id=m.user_id WHERE m.call_id=? ORDER BY m.joined_at,u.id LIMIT ?",
    call.id,
    VOICE_PEOPLE_MAX,
  );
  const { extraParticipants } = await import("./calls/extras");
  const guests = (await extraParticipants(call.id).catch(() => [])).map((g) => ({ id: g.id, name: g.name, joined_at: g.joinedAt }));
  return [...members, ...guests]
    .sort((a, b) => Number(a.joined_at) - Number(b.joined_at))
    .slice(0, VOICE_PEOPLE_MAX)
    .map((p) => ({ id: p.id, name: p.name }));
}

// The running call of the conversation `user` is in (the one a message
// announces), or a 409.
export async function callToAnnounce(user: Identity, channel: Pick<ChatChannel, "id" | "kind">) {
  const row = await one<{ id: string }>(
    "SELECT c.id FROM calls c JOIN call_members m ON m.call_id=c.id AND m.user_id=? WHERE c.context_kind=? AND c.context_id=?",
    user.id,
    channel.kind,
    channel.id,
  );
  if (!row) throw new HttpError(409, CHAT_CALL_TEXTS.notInCall);
  return row.id;
}

// Who the announcement rings: everyone in a direct conversation, the
// mentioned people in a channel. Pure (tests/chat-calls.test.ts).
export function ringTargets(kind: "channel" | "direct", members: string[], mentioned: string[], self: string) {
  return [...new Set(kind === "direct" ? members : mentioned)].filter((p) => p !== self);
}
export async function ringForAnnouncement(user: Identity, channel: Pick<ChatChannel, "id" | "kind">, callId: string, mentioned: string[]) {
  const members = channel.kind === "direct" ? (await all<{ user_id: string }>("SELECT user_id FROM chat_members WHERE channel_id=?", channel.id)).map((r) => r.user_id) : [];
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
    const push = await one<{ n: number | string }>(`SELECT CASE WHEN ${notificationOn("push", "?", "'chat'")} THEN 1 ELSE 0 END n`, person);
    if (!Number(push?.n)) continue;
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,link,push_only,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'chat',?,1,${NOTIFICATION_FIELD_VALUES})`,
      id(),
      person,
      `${ring.by.name} ruft dich an`,
      `#chat/${ring.context.id}`,
      ...notificationFields({ actorId: ring.by.id, subtype: "call_ring", params: { actor: ring.by.name } }),
    );
  }
});

// What a ring's push tells the app (#955) besides its text: the call, its
// context and who rings – so the app can show the incoming call screen
// (CallKit, Android's call notification) and join the right call without
// opening the conversation first. null when the call is over.
export const RING_TTL_S = 60;
export async function ringPushData(link: string | null, actor: string | null) {
  const channelId = link ? /^#chat\/([0-9a-f-]{36})$/.exec(link)?.[1] : undefined;
  if (!channelId) return null;
  const call = await one<{ id: string; context_kind: string }>("SELECT id,context_kind FROM calls WHERE context_id=? AND context_kind IN ('channel','direct')", channelId);
  if (!call) return null;
  return { type: "call" as const, call: call.id, context: `${call.context_kind}:${channelId}`, by: (actor ?? "").slice(0, 100) };
}

// Whether a ring's push may still go: the call runs and the person may
// still take part (lib/push.ts).
export async function ringStillOn(userId: string, link: string) {
  const channelId = /^#chat\/([0-9a-f-]{36})$/.exec(link)?.[1];
  if (!channelId) return false;
  const call = await one<{ id: string }>("SELECT id FROM calls WHERE context_id=? AND context_kind IN ('channel','direct')", channelId);
  if (!call) return false;
  if (await one("SELECT 1 x FROM call_members WHERE call_id=? AND user_id=?", call.id, userId)) return false;
  const { chatLinkReadable } = await import("./chat");
  return await chatLinkReadable(userId, link);
}
