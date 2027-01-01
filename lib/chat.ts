// Chat (#951, epic #956): channels per space, direct messages and threads.
// The server foundation – the UI (a "Chat" section in the sidebar, opening
// in the main area or the split pane) builds on these commands and reads.
// Tables: lib/db.ts migrateChat (schema 169) and migrateChatExtras (171,
// lib/chat-extras.ts: pins, messages sent later, reminders, read receipts,
// encrypted channel names, files uploaded into a conversation).
//
// Who may do what (no permission model of its own – the space's rights):
//   - Only full members of the workspace: guests of the workspace, people
//     with a share link and anonymous visitors never see any chat.
//   - A public channel of a space: whoever may read the space reads it
//     (spaceRole() viewer or more); posting, replying and reacting need
//     comment rights – in Flowplan every member with read access to a page
//     may comment on it, so that is also spaceRole() viewer or more
//     (POST_MIN below, the one place to change it). A read-only API token
//     only reads. Creating channels: whoever may edit the space (editor,
//     owner). Renaming, archiving and the members of a private channel:
//     the same. Deleting a channel and other people's messages: who manages
//     the space (lib/workspace-lifecycle.ts canManageSpace – the workspace's
//     owners, the space's owner).
//   - A private channel: the same, and only for its members (chat_members);
//     losing access to the space ends access to the channel.
//   - A direct conversation: its members only (two to CHAT_DIRECT_MAX full
//     members of one workspace), fixed when it is opened.
//   - Every space has its channel "Allgemein"/"General" (general=1), made
//     once chat is on for the workspace and the space is listed; it can be
//     neither renamed, archived, made private nor deleted.
//   - Own messages stay editable and deletable for good; an edit sets
//     edited_at ("bearbeitet").
//
// Text is Markdown (the editor's subset), rendered by the client as React
// text – never as HTML. References inside it are tokens the server resolves
// per reader: <@account> a person, <!channel> everyone in the conversation,
// <#page:id> or <#page:id/record> a page or record. A page's title is sent
// (refs.pages) only to a reader who may read it, and not behind a journal
// PIN, a protection password (#950) or end-to-end encryption – so a link
// never gives away the title of a page the reader cannot open.
//
// End-to-end encrypted spaces: a channel message is ciphertext from the
// browser (`cipher`, encrypted with the space key like an encrypted title:
// {"v":keyVersion,"d":base64}); the server never sees, searches or
// summarises its text. The people it mentions come along as a list
// (`mentions`), for the notifications.
//
// Notifications (lib/notification-kinds.ts): a mention is a "mention"
// (subtype chat_mention, also in the inbox), a direct message, a reply in a
// thread one wrote in, or a message in a channel set to "Alle Nachrichten"
// is a "chat" notification (push only by default). Per conversation and
// person (chat_reads.notify): 'all', 'mentions' or 'muted'; channels are
// 'mentions' by default (no notification for ordinary messages), direct
// conversations 'all'.
//
// Live: every change signals the conversation on the workspace's live
// channel (lib/workspace-live.ts "chat"), only to people who may read it;
// the tab then asks for the new messages.
import { z } from "zod";
import { all, audit, id, one, run, sql, writeGeneration } from "./db";
import { HttpError } from "./auth";
import { isGuest, memberRole, pageRole, primePeople, spaceRole } from "./permissions";
import { memoized, primeMemo, withReadMemo } from "./read-memo";
import { canManageSpace } from "./workspace-lifecycle";
import { encryptedSpace } from "./e2ee-server";
import { lockedPageIds, pageShielded } from "./journal-extras";
import { moduleOffWhere, requireModuleIn } from "./workspace-modules";
import { notificationOn } from "./notification-kinds";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationExcerpt, notificationFields } from "./notification-fields";
import { chatsChanged } from "./workspace-live";
import { announcesCall, channelRules, effectiveRetention, mayAlsoChannel, mayMentionChannel, mayPostTop, mayReply, mayStartCall, retentionAllowed, slowWait, SNOOZE_MAX_MS, CALL_RULES, MENTION_RULES, POST_RULES, SLOW_MODE_MAX, SLOW_MODE_MIN, type ChannelRules, type Standing } from "./chat-rules";
import { cardsPlainText, storedCards, type WebhookCard } from "./chat-webhook-format";
import type { Identity, Page, Role, Space } from "./types";

// ---- Limits ----

export const CHAT_LIMITS = {
  // Characters of a message's Markdown.
  text: 8000,
  // Characters of the ciphertext of an encrypted message.
  cipher: 64_000,
  name: 80,
  topic: 250,
  // Characters of a channel's description (schema 185).
  description: 1000,
  // People in a direct conversation, the writer included.
  direct: 9,
  // Files of the media library one message shows.
  attachments: 10,
  // People named in one encrypted message's mention list.
  mentions: 50,
  // Messages of one page of the history.
  page: 100,
  // Members a private channel takes in one change.
  members: 200,
  // People notified of one @channel at most.
  channelMention: 500,
  // Retention: from one day to 100 years.
  retentionMax: 36_500,
} as const;
export const CHAT_DIRECT_MAX = CHAT_LIMITS.direct;
// The least role in the space that posts (comment rights, see above).
const POST_MIN: Role = "viewer";
const MANAGE_MIN: Role = "editor";
const rank: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

// ---- Texts (English in lib/i18n-errors.ts) ----

export const CHAT_TEXTS = {
  membersOnly: "Der Chat ist nur für Mitglieder des Arbeitsbereichs.",
  notFound: "Unterhaltung nicht gefunden.",
  messageNotFound: "Nachricht nicht gefunden.",
  noPost: "Du darfst in dieser Unterhaltung nicht schreiben.",
  noManage: "Diese Unterhaltung verwaltet, wer den Bereich bearbeiten darf.",
  noDelete: "Nur die Verfasserin, der Verfasser oder wer den Bereich verwaltet, löscht diese Nachricht.",
  notOwn: "Nur eigene Nachrichten lassen sich bearbeiten.",
  archived: "Diese Unterhaltung ist archiviert.",
  general: "Der Kanal „Allgemein“ lässt sich nicht umbenennen, archivieren oder löschen.",
  cipherNeeded: "In verschlüsselten Bereichen sind Nachrichten verschlüsselt.",
  plainNeeded: "Nur Nachrichten verschlüsselter Bereiche sind verschlüsselt.",
  empty: "Die Nachricht ist leer.",
  threadDepth: "Auf eine Antwort lässt sich nicht antworten.",
  directPeople: "Eine Direktnachricht geht an Mitglieder dieses Arbeitsbereichs.",
  notPrivate: "Mitglieder gibt es nur in privaten Kanälen.",
  memberAccess: "Nur wer den Bereich lesen darf, kommt in den Kanal.",
  attachment: "Diese Datei lässt sich hier nicht anhängen.",
  nameTaken: "Einen Kanal mit diesem Namen gibt es in diesem Bereich schon.",
  deleted: "Diese Nachricht wurde gelöscht.",
  retentionOwners: "Die Aufbewahrung legen die Eigentümer des Arbeitsbereichs fest.",
  // A channel's settings and rules (schema 185, lib/chat-rules.ts).
  postAdmins: "In diesem Kanal schreiben nur Kanal-Admins.",
  postEditors: "In diesem Kanal schreiben nur Kanal-Admins und wer den Bereich bearbeiten darf.",
  threadsOnly: "In diesem Kanal antwortest du in Threads.",
  threadsOnlyAlso: "In diesem Kanal bleiben Antworten im Thread.",
  channelMention: "@channel verwenden in diesem Kanal nur Kanal-Admins.",
  noCall: "In dieser Unterhaltung darfst du keinen Anruf starten.",
  channelAdmins: "Das ändern nur Kanal-Admins.",
  adminTarget: "Kanal-Admin wird nur, wer den Kanal lesen darf.",
  retentionLonger: "Ein Kanal bewahrt Nachrichten höchstens so lange auf wie der Arbeitsbereich.",
  linkedPage: "Diese Seite lässt sich hier nicht verknüpfen.",
  generalPublic: "Der Kanal „Allgemein“ bleibt öffentlich, und niemand verlässt ihn.",
  encryptedDetails: "In verschlüsselten Bereichen haben Kanäle kein Thema, keine Beschreibung und kein Symbol.",
  exportEncrypted: "Unterhaltungen verschlüsselter Bereiche lassen sich nicht exportieren: Der Server kann sie nicht lesen.",
  snooze: "Wähle ein Ende zwischen jetzt und acht Tagen.",
  // Voice rooms (schema 187).
  voiceAnnounce: "In einem Sprachraum wird ein Anruf nicht angekündigt.",
} as const;
// "Langsamer Modus" (English in lib/i18n-errors.ts patterns).
export const slowModeText = (seconds: number) => `Langsamer Modus: Du kannst in ${seconds} Sekunden wieder schreiben.`;
const fail = (status: number, text: string): never => {
  throw new HttpError(status, text);
};

// ---- Stored rows ----

export type ChatChannel = {
  id: string;
  workspace_id: string;
  space_id: string | null;
  kind: "channel" | "direct";
  name: string | null;
  topic: string | null;
  private: number;
  general: number;
  dm_key: string | null;
  created_by: string | null;
  created_at: number;
  archived_at: number | null;
  last_seq: number;
  last_message_at: number | null;
  // Schema 171: the name in an end-to-end encrypted space (name NULL).
  name_cipher?: string | null;
  // Schema 185: the channel's settings (lib/chat-rules.ts).
  icon?: string | null;
  description?: string | null;
  linked_page_id?: string | null;
  post_rule?: string | null;
  mention_rule?: string | null;
  call_rule?: string | null;
  threads_only?: number | null;
  slow_mode?: number | null;
  retention_days?: number | null;
  // Schema 187: a voice room (lib/chat-rules.ts mayEnterVoiceRoom).
  voice?: number | null;
};
export type ChatMessageRow = {
  id: string;
  channel_id: string;
  seq: number;
  author_id: string | null;
  thread_id: string | null;
  also_channel: number;
  text: string | null;
  cipher: string | null;
  mentions: string | null;
  reply_count: number;
  last_reply_at: number | null;
  created_at: number;
  edited_at: number | null;
  deleted_at: number | null;
  // Schema 172: the message announces this call of the conversation.
  call_id?: string | null;
  // Schema 183: brought in by the Slack import (lib/chat-slack-import.ts) –
  // where from, and the writer's name when they have no account here.
  import_key?: string | null;
  import_author?: string | null;
  // Schema 207: posted by an incoming webhook (lib/chat-webhooks.ts) – its
  // id, the name and emoji it showed, Slack's attachments as cards.
  webhook_id?: string | null;
  webhook_name?: string | null;
  webhook_icon?: string | null;
  webhook_cards?: string | null;
};
export type NotifyLevel = "all" | "mentions" | "muted";

const uuid = z.uuid();
const asUser = (userId: string) => ({ id: userId }) as Identity;
const channelRow = async (channelId: string) => await one<ChatChannel>("SELECT * FROM chat_channels WHERE id=?", channelId);
const spaceRow = async (spaceId: string) => await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);

// ---- Who may do what ----

// A full member of the workspace (not a guest): the only people with chat.
export async function chatRole(user: Pick<Identity, "id">, workspaceId: string): Promise<Role | null> {
  const role = await memberRole(user as Identity, workspaceId);
  if (!role || (await isGuest(user, workspaceId))) return null;
  return role;
}
async function requireChatPerson(user: Identity, workspaceId: string) {
  const role = await chatRole(user, workspaceId);
  if (!role) fail(403, CHAT_TEXTS.membersOnly);
  return role!;
}
// Chat on for the workspace (and the instance): needed to write.
export async function chatEnabled(workspaceId: string) {
  return (await moduleOffWhere("chat", workspaceId)) === null;
}

// read – reads the conversation; post – writes there at all (reactions,
// pins, own edits); top – new messages in the channel itself; reply –
// replies in a thread; also – a reply also to the channel; channelMention –
// @channel; call – starts a call; manage – name, topic, description,
// icon, linked page, members, archive (editors of the space and channel
// admins); channelAdmin – the channel's rules (lib/chat-rules.ts); admin –
// manages the space (deletes the channel, others' messages).
export type ChatAccess = {
  read: boolean;
  post: boolean;
  top: boolean;
  reply: boolean;
  also: boolean;
  channelMention: boolean;
  call: boolean;
  manage: boolean;
  channelAdmin: boolean;
  admin: boolean;
  editor: boolean;
  encrypted: boolean;
};
const NONE: ChatAccess = { read: false, post: false, top: false, reply: false, also: false, channelMention: false, call: false, manage: false, channelAdmin: false, admin: false, editor: false, encrypted: false };
const memberKey = (channelId: string, userId: string) => `chat-member:${channelId}:${userId}`;
const isMember = async (channelId: string, userId: string) =>
  await memoized(memberKey(channelId, userId), async () => !!(await one("SELECT 1 FROM chat_members WHERE channel_id=? AND user_id=?", channelId, userId)));

// What reading a conversation takes – a member of a direct conversation; a
// role in the channel's space, and membership when it is private –, with
// the space and that role. null: the person does not read it.
async function reading(user: Identity, channel: ChatChannel): Promise<{ space: Space; role: Role } | "direct" | null> {
  if (!(await chatRole(user, channel.workspace_id))) return null;
  if (channel.kind === "direct") return (await isMember(channel.id, user.id)) ? "direct" : null;
  const space = channel.space_id ? await memoized(`space:${channel.space_id}`, async () => await spaceRow(channel.space_id!)) : undefined;
  if (!space || space.deleted_at || space.workspace_id !== channel.workspace_id) return null;
  const role = await spaceRole(user, space);
  if (!role || (channel.private && !(await isMember(channel.id, user.id)))) return null;
  return { space, role };
}
export async function chatAccess(user: Identity, channel: ChatChannel): Promise<ChatAccess> {
  const found = await reading(user, channel);
  if (!found) return NONE;
  const writes = user.apiScope !== "read";
  if (found === "direct") {
    const post = writes && !channel.archived_at;
    return { ...NONE, read: true, post, top: post, reply: post, also: post, channelMention: post, call: post };
  }
  const { space, role } = found;
  const encrypted = !!(await encryptedSpace(space.id));
  const admin = writes && (await canManageSpace(user, space));
  const editor = writes && rank[role] >= rank[MANAGE_MIN];
  const channelAdmin = writes && (admin || (!!channel.created_by && channel.created_by === user.id) || (await isPromoted(channel.id, user.id)));
  const standing: Standing = { base: writes && !channel.archived_at && rank[role] >= rank[POST_MIN], editor, admin: channelAdmin };
  const rules = channelRules(channel);
  return {
    read: true,
    post: standing.base,
    top: mayPostTop(rules, standing),
    reply: mayReply(rules, standing),
    also: mayAlsoChannel(rules, standing),
    channelMention: mayMentionChannel(rules, standing),
    call: mayStartCall(rules, standing),
    manage: editor || channelAdmin,
    channelAdmin,
    admin,
    editor,
    encrypted,
  };
}
const adminKey = (channelId: string, userId: string) => `chat-admin:${channelId}:${userId}`;
const isPromoted = async (channelId: string, userId: string) =>
  await memoized(adminKey(channelId, userId), async () => !!(await one("SELECT 1 FROM chat_admins WHERE channel_id=? AND user_id=?", channelId, userId)));
export async function mayReadChannel(user: Identity, channel: ChatChannel) {
  return !!(await reading(user, channel));
}
// Which of these people may read the conversation, in their order: the same
// question for each, what it looks up read at once.
async function whoMayRead(channel: ChatChannel, people: string[], limit = Infinity): Promise<string[]> {
  return await withReadMemo(async () => {
    await primePeople(channel.workspace_id, people, [channel.space_id]);
    await primeMembers([channel], people);
    const out: string[] = [];
    for (const person of people) {
      if (out.length >= limit) break;
      if (await mayReadChannel(asUser(person), channel)) out.push(person);
    }
    return out;
  });
}
// isMember() of these people in the conversations where it counts.
async function primeMembers(channels: ChatChannel[], people: string[]) {
  const closed = channels.filter((c) => c.kind === "direct" || c.private).map((c) => c.id);
  if (!closed.length || people.length < 8) return;
  const before = writeGeneration();
  const rows = await all<{ channel_id: string; user_id: string }>(`SELECT channel_id,user_id FROM chat_members WHERE channel_id IN ${sql.jsonValues()}`, JSON.stringify(closed));
  if (writeGeneration() !== before) return;
  const members = new Set(rows.map((r) => memberKey(r.channel_id, r.user_id)));
  primeMemo(closed.flatMap((channelId) => people.map((person): [string, unknown] => [memberKey(channelId, person), members.has(memberKey(channelId, person))])));
}
// isMember() and isPromoted() of one person in all of these conversations.
async function primeStanding(userId: string, channels: ChatChannel[]) {
  const before = writeGeneration();
  const member = new Set((await all<{ channel_id: string }>("SELECT channel_id FROM chat_members WHERE user_id=?", userId)).map((r) => r.channel_id));
  const admin = new Set((await all<{ channel_id: string }>("SELECT channel_id FROM chat_admins WHERE user_id=?", userId)).map((r) => r.channel_id));
  if (writeGeneration() !== before) return;
  primeMemo(
    channels.flatMap((c): [string, unknown][] => [
      [memberKey(c.id, userId), member.has(c.id)],
      [adminKey(c.id, userId), admin.has(c.id)],
    ]),
  );
}
// A conversation the person may read (404 otherwise: nobody learns that a
// private channel exists).
export async function requireChannel(user: Identity, channelId: unknown) {
  const channel = await channelRow(uuid.parse(channelId));
  if (!channel) fail(404, CHAT_TEXTS.notFound);
  const access = await chatAccess(user, channel!);
  if (!access.read) fail(404, CHAT_TEXTS.notFound);
  return { channel: channel!, access };
}
async function requireMessage(user: Identity, messageId: unknown) {
  const message = await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", uuid.parse(messageId));
  if (!message) fail(404, CHAT_TEXTS.messageNotFound);
  const { channel, access } = await requireChannel(user, message!.channel_id);
  return { message: message!, channel, access };
}
async function requirePost(user: Identity, channel: ChatChannel, access: ChatAccess) {
  await requireModuleIn("chat", channel.workspace_id);
  if (channel.archived_at) fail(409, CHAT_TEXTS.archived);
  if (!access.post) fail(403, CHAT_TEXTS.noPost);
}

// The ids of `channelIds` in `workspaceId` the person may read (the live
// signal, lib/workspace-live.ts).
export async function readableChats(user: Identity, workspaceId: string, channelIds: string[]): Promise<string[]> {
  if (!channelIds.length) return [];
  const out: string[] = [];
  for (const channel of await channelsOf(workspaceId, channelIds)) if (await mayReadChannel(user, channel)) out.push(channel.id);
  return out;
}
// Remembered for a round of the live signal, which asks for everyone
// connected: shared rows, never changed.
const channelsOf = async (workspaceId: string, channelIds: string[]) => {
  const ids = JSON.stringify(channelIds);
  const rows = await memoized(`chat-channels:${ids}`, async () => await all<ChatChannel>(`SELECT * FROM chat_channels WHERE id IN ${sql.jsonValues()}`, ids));
  return rows.filter((c) => c.workspace_id === workspaceId);
};
// Before readableChats() is asked for each of these people (withReadMemo).
export async function primeReadableChats(workspaceId: string, people: string[], channelIds: string[]) {
  const channels = await channelsOf(workspaceId, channelIds);
  if (!channels.length) return;
  await primePeople(
    workspaceId,
    people,
    channels.map((c) => c.space_id),
  );
  await primeMembers(channels, people);
}

// Everyone who may read a conversation (notifications of @channel and of
// "Alle Nachrichten"): the members of a private channel or a direct
// conversation, the readers of the space for a public channel.
export async function readers(channel: ChatChannel, limit: number = CHAT_LIMITS.channelMention): Promise<string[]> {
  const candidates =
    channel.kind === "direct" || channel.private
      ? await all<{ user_id: string }>("SELECT user_id FROM chat_members WHERE channel_id=? ORDER BY joined_at,user_id", channel.id)
      : await all<{ user_id: string }>(
          "SELECT m.user_id FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.disabled=0 ORDER BY u.created_at,m.user_id",
          channel.workspace_id,
        );
  return await whoMayRead(
    channel,
    candidates.map((c) => c.user_id),
    limit,
  );
}

// ---- Channels ----

// The space's channel "Allgemein": made once (the unique index keeps it one).
async function ensureGeneral(space: Space) {
  await run(
    "INSERT INTO chat_channels(id,workspace_id,space_id,kind,name,private,general,created_at) VALUES(?,?,?,'channel',NULL,0,1,?) ON CONFLICT DO NOTHING",
    id(),
    space.workspace_id,
    space.id,
    Date.now(),
  );
}

const channelName = z
  .string()
  .trim()
  .min(1)
  .max(CHAT_LIMITS.name)
  .refine((v) => !/[\u0000-\u001f<>]/.test(v), "Ungültige Eingabe.");
const topic = z.string().trim().max(CHAT_LIMITS.topic);
const userIds = (max: number) => z.array(uuid).max(max);

async function nameFree(spaceId: string, name: string, except?: string) {
  const taken = await one(
    `SELECT 1 FROM chat_channels WHERE space_id=? AND ${sql.ieq("name")} AND archived_at IS NULL${except ? " AND id<>?" : ""}`,
    spaceId,
    name,
    ...(except ? [except] : []),
  );
  if (taken) fail(409, CHAT_TEXTS.nameTaken);
}
// People who may join a private channel: full members who may read the space.
async function addMembers(user: Identity, channel: ChatChannel, people: string[]) {
  const space = (await spaceRow(channel.space_id!))!;
  for (const person of new Set(people)) {
    if (!(await chatRole(asUser(person), channel.workspace_id)) || !(await spaceRole(asUser(person), space))) fail(400, CHAT_TEXTS.memberAccess);
    await run("INSERT INTO chat_members(channel_id,user_id,added_by,joined_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", channel.id, person, user.id, Date.now());
  }
}

export async function createChannel(user: Identity, input: unknown) {
  const b = z
    .object({
      // A client-chosen id: an encrypted name is bound to it.
      id: uuid.optional(),
      spaceId: uuid,
      name: channelName.optional(),
      nameCipher: cipherText.optional(),
      topic: topic.optional(),
      private: z.boolean().optional(),
      members: userIds(CHAT_LIMITS.members).optional(),
      // A voice room (schema 187, lib/chat-rules.ts).
      voice: z.boolean().optional(),
    })
    .parse(input);
  const space = await spaceRow(b.spaceId);
  if (!space || space.deleted_at) fail(404, "Bereich nicht gefunden.");
  await requireChatPerson(user, space!.workspace_id);
  await requireModuleIn("chat", space!.workspace_id);
  const role = await spaceRole(user, space!);
  if (!role || rank[role] < rank[MANAGE_MIN] || user.apiScope === "read") fail(403, CHAT_TEXTS.noManage);
  await ensureGeneral(space!);
  // End-to-end encrypted spaces: the name encrypted in the browser, the
  // topic left out (it would be readable).
  const encrypted = !!(await encryptedSpace(space!.id));
  if (encrypted ? !b.nameCipher || b.name !== undefined || !!b.topic : !b.name || b.nameCipher !== undefined) fail(400, encrypted ? CHAT_TEXTS.cipherNeeded : CHAT_TEXTS.plainNeeded);
  if (!encrypted) await nameFree(space!.id, b.name!);
  if (b.id && (await channelRow(b.id))) fail(409, "Diese Kennung ist bereits vergeben.");
  const channelId = b.id ?? id();
  await run(
    "INSERT INTO chat_channels(id,workspace_id,space_id,kind,name,name_cipher,topic,private,created_by,created_at,voice) VALUES(?,?,?,'channel',?,?,?,?,?,?,?)",
    channelId,
    space!.workspace_id,
    space!.id,
    b.name ?? null,
    b.nameCipher ?? null,
    b.topic || null,
    b.private ? 1 : 0,
    user.id,
    Date.now(),
    b.voice ? 1 : 0,
  );
  const channel = (await channelRow(channelId))!;
  if (b.private) await addMembers(user, channel, [user.id, ...(b.members || [])]);
  chatsChanged([channelId]);
  return { id: channelId };
}

// A channel's icon: one emoji (the reactions' rule).
const channelIcon = () => reactionEmoji;
const description = z.string().trim().max(CHAT_LIMITS.description);
const updateInput = z.object({
  channelId: uuid,
  name: channelName.optional(),
  nameCipher: z.string().optional(),
  topic: topic.nullable().optional(),
  archived: z.boolean().optional(),
  // Schema 185 (lib/chat-rules.ts). Who manages the channel (editors of
  // the space, channel admins):
  icon: z.string().nullable().optional(),
  description: description.nullable().optional(),
  linkedPageId: uuid.nullable().optional(),
  // … and only channel admins:
  private: z.boolean().optional(),
  postRule: z.enum(POST_RULES as [string, ...string[]]).optional(),
  mentionRule: z.enum(MENTION_RULES as [string, ...string[]]).optional(),
  callRule: z.enum(CALL_RULES as [string, ...string[]]).optional(),
  threadsOnly: z.boolean().optional(),
  slowMode: z.number().int().min(SLOW_MODE_MIN).max(SLOW_MODE_MAX).nullable().optional(),
  retentionDays: z.number().int().min(1).max(CHAT_LIMITS.retentionMax).nullable().optional(),
  voice: z.boolean().optional(),
});
export async function updateChannel(user: Identity, input: unknown) {
  const b = updateInput.parse(input);
  if (b.nameCipher !== undefined) cipherText.parse(b.nameCipher);
  if (b.icon) channelIcon().parse(b.icon);
  const { channel, access } = await requireChannel(user, b.channelId);
  if (channel.kind !== "channel" || !access.manage) fail(403, CHAT_TEXTS.noManage);
  await requireModuleIn("chat", channel.workspace_id);
  if (channel.general && (b.name !== undefined || b.nameCipher !== undefined || b.archived !== undefined)) fail(409, CHAT_TEXTS.general);
  if (channel.general && b.private !== undefined) fail(409, CHAT_TEXTS.generalPublic);
  if (access.encrypted ? b.name !== undefined || !!b.topic : b.nameCipher !== undefined) fail(400, access.encrypted ? CHAT_TEXTS.cipherNeeded : CHAT_TEXTS.plainNeeded);
  if (access.encrypted && (!!b.icon || !!b.description)) fail(400, CHAT_TEXTS.encryptedDetails);
  const rules = b.private !== undefined || b.postRule !== undefined || b.mentionRule !== undefined || b.callRule !== undefined || b.threadsOnly !== undefined || b.slowMode !== undefined || b.retentionDays !== undefined || b.voice !== undefined;
  if (rules && !access.channelAdmin) fail(403, CHAT_TEXTS.channelAdmins);
  if (b.retentionDays !== undefined) {
    const workspaceDays = (await one<{ chat_retention_days: number | null }>("SELECT chat_retention_days FROM workspaces WHERE id=?", channel.workspace_id))?.chat_retention_days ?? null;
    if (!retentionAllowed(b.retentionDays, workspaceDays === null ? null : Number(workspaceDays))) fail(400, CHAT_TEXTS.retentionLonger);
  }
  if (b.linkedPageId) {
    // A page of this workspace the person may read (it is shown to each
    // reader only when they may read it too).
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", b.linkedPageId);
    if (!page || page.deleted_at || page.workspace_id !== channel.workspace_id || !(await pageRole(user, page))) fail(400, CHAT_TEXTS.linkedPage);
  }
  if (b.nameCipher !== undefined) await run("UPDATE chat_channels SET name_cipher=? WHERE id=?", b.nameCipher, channel.id);
  if (b.name !== undefined) {
    await nameFree(channel.space_id!, b.name, channel.id);
    await run("UPDATE chat_channels SET name=? WHERE id=?", b.name, channel.id);
  }
  if (b.topic !== undefined) await run("UPDATE chat_channels SET topic=? WHERE id=?", b.topic || null, channel.id);
  if (b.archived !== undefined) await run("UPDATE chat_channels SET archived_at=? WHERE id=?", b.archived ? Date.now() : null, channel.id);
  if (b.icon !== undefined) await run("UPDATE chat_channels SET icon=? WHERE id=?", b.icon || null, channel.id);
  if (b.description !== undefined) await run("UPDATE chat_channels SET description=? WHERE id=?", b.description || null, channel.id);
  if (b.linkedPageId !== undefined) await run("UPDATE chat_channels SET linked_page_id=? WHERE id=?", b.linkedPageId, channel.id);
  if (b.postRule !== undefined) await run("UPDATE chat_channels SET post_rule=? WHERE id=?", b.postRule === "all" ? null : b.postRule, channel.id);
  if (b.mentionRule !== undefined) await run("UPDATE chat_channels SET mention_rule=? WHERE id=?", b.mentionRule === "all" ? null : b.mentionRule, channel.id);
  if (b.callRule !== undefined) await run("UPDATE chat_channels SET call_rule=? WHERE id=?", b.callRule === "all" ? null : b.callRule, channel.id);
  if (b.threadsOnly !== undefined) await run("UPDATE chat_channels SET threads_only=? WHERE id=?", b.threadsOnly ? 1 : 0, channel.id);
  if (b.slowMode !== undefined) await run("UPDATE chat_channels SET slow_mode=? WHERE id=?", b.slowMode, channel.id);
  if (b.retentionDays !== undefined) await run("UPDATE chat_channels SET retention_days=? WHERE id=?", b.retentionDays, channel.id);
  if (b.voice !== undefined) await run("UPDATE chat_channels SET voice=? WHERE id=?", b.voice ? 1 : 0, channel.id);
  if (b.private !== undefined && b.private !== !!channel.private) await setPrivate(user, channel, b.private);
  chatsChanged([channel.id]);
  return { ok: true };
}

// Public to private: whoever reads the channel now and has not left it
// (has opened it at least once), the person switching and the channel's
// creator become its members – up to CHAT_LIMITS.members; nobody else
// sees it any more. Private to public: everyone who may read the space
// sees it; the members stay (they matter again should it turn private).
async function setPrivate(user: Identity, channel: ChatChannel, on: boolean) {
  if (on) {
    const opened = new Set((await all<{ user_id: string }>("SELECT user_id FROM chat_reads WHERE channel_id=? AND left_at IS NULL", channel.id)).map((r) => r.user_id));
    const keep = (await readers(channel, CHAT_LIMITS.channelMention)).filter((p) => opened.has(p) || p === channel.created_by);
    const people = [...new Set([user.id, ...keep])].slice(0, CHAT_LIMITS.members);
    for (const person of people)
      await run("INSERT INTO chat_members(channel_id,user_id,added_by,joined_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", channel.id, person, user.id, Date.now());
  }
  await run("UPDATE chat_channels SET private=? WHERE id=?", on ? 1 : 0, channel.id);
  await audit(user.id, on ? "chat.channel.private" : "chat.channel.public", channel.id, channel.name ?? "");
}

// Deleting a channel with its messages: who manages the space.
export async function deleteChannel(user: Identity, input: unknown) {
  const b = z.object({ channelId: uuid }).parse(input);
  const { channel, access } = await requireChannel(user, b.channelId);
  if (channel.kind !== "channel" || !access.admin) fail(403, CHAT_TEXTS.noDelete);
  if (channel.general) fail(409, CHAT_TEXTS.general);
  await forgetNotifications(channel.id);
  await (await import("./chat-files")).purgeChatFilesOfChannels([channel.id]);
  await run("DELETE FROM chat_channels WHERE id=?", channel.id);
  chatsChanged([channel.id]);
  return { ok: true };
}

// Members of a private channel: anyone in it adds people who may read the
// space; who may edit the space also removes them. Everyone may leave.
export async function channelMembers(user: Identity, input: unknown) {
  const b = z.object({ channelId: uuid, add: userIds(CHAT_LIMITS.members).optional(), remove: userIds(CHAT_LIMITS.members).optional() }).parse(input);
  const { channel, access } = await requireChannel(user, b.channelId);
  if (channel.kind !== "channel" || !channel.private) fail(400, CHAT_TEXTS.notPrivate);
  await requireModuleIn("chat", channel.workspace_id);
  if (!access.post) fail(403, CHAT_TEXTS.noPost);
  if (b.add?.length) await addMembers(user, channel, b.add);
  const others = (b.remove || []).filter((p) => p !== user.id);
  if (others.length && !access.manage) fail(403, CHAT_TEXTS.noManage);
  // Whoever goes is no admin of the channel either, also when they come back.
  for (const person of b.remove || []) {
    await run("DELETE FROM chat_members WHERE channel_id=? AND user_id=?", channel.id, person);
    await run("DELETE FROM chat_admins WHERE channel_id=? AND user_id=?", channel.id, person);
  }
  chatsChanged([channel.id]);
  return { members: await memberList(channel.id) };
}
// Leaving: a private channel or a direct conversation – the membership
// goes; a public channel – it leaves the person's list (chat_reads.left_at)
// and tells them only of personal mentions until they join again.
// "Allgemein" is left by nobody.
export async function leaveChannel(user: Identity, input: unknown) {
  const b = z.object({ channelId: uuid }).parse(input);
  const { channel } = await requireChannel(user, b.channelId);
  if (channel.kind === "direct" || channel.private) {
    await run("DELETE FROM chat_members WHERE channel_id=? AND user_id=?", channel.id, user.id);
    await run("DELETE FROM chat_reads WHERE channel_id=? AND user_id=?", channel.id, user.id);
    await run("DELETE FROM chat_admins WHERE channel_id=? AND user_id=?", channel.id, user.id);
  } else {
    if (channel.general) fail(409, CHAT_TEXTS.generalPublic);
    await run(
      "INSERT INTO chat_reads(channel_id,user_id,read_seq,left_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(channel_id,user_id) DO UPDATE SET left_at=excluded.left_at,updated_at=excluded.updated_at",
      channel.id,
      user.id,
      channel.last_seq,
      Date.now(),
      Date.now(),
    );
  }
  chatsChanged([channel.id]);
  return { ok: true };
}
// Joining a public channel again (one may read it all along).
export async function joinChannel(user: Identity, input: unknown) {
  const b = z.object({ channelId: uuid }).parse(input);
  const { channel } = await requireChannel(user, b.channelId);
  // A private channel or a direct conversation: one reads it as a member.
  if (channel.kind !== "channel" || channel.private) return { ok: true };
  await run("UPDATE chat_reads SET left_at=NULL,updated_at=? WHERE channel_id=? AND user_id=?", Date.now(), channel.id, user.id);
  chatsChanged([channel.id]);
  return { ok: true };
}
const memberList = async (channelId: string) =>
  await all<{ id: string; name: string }>("SELECT u.id,u.name FROM chat_members c JOIN users u ON u.id=c.user_id WHERE c.channel_id=? ORDER BY lower(u.name),u.id", channelId);

// A direct conversation with these people (the writer included): the
// existing one, else a new one.
export async function openDirect(user: Identity, input: unknown) {
  const b = z.object({ workspaceId: uuid, userIds: userIds(CHAT_LIMITS.direct - 1) }).parse(input);
  await requireChatPerson(user, b.workspaceId);
  await requireModuleIn("chat", b.workspaceId);
  if (user.apiScope === "read") fail(403, "Dieses API-Token darf nur lesen.");
  const people = [...new Set([user.id, ...b.userIds])].sort();
  for (const person of people) {
    const active = await one("SELECT 1 FROM users WHERE id=? AND disabled=0", person);
    if (!active || !(await chatRole(asUser(person), b.workspaceId))) fail(400, CHAT_TEXTS.directPeople);
  }
  const key = people.join(",");
  const existing = await one<{ id: string }>("SELECT id FROM chat_channels WHERE workspace_id=? AND dm_key=?", b.workspaceId, key);
  if (existing) {
    // Someone who left comes back by opening it again.
    if (!(await isMember(existing.id, user.id)))
      await run("INSERT INTO chat_members(channel_id,user_id,added_by,joined_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", existing.id, user.id, user.id, Date.now());
    return { id: existing.id, created: false };
  }
  const channelId = id();
  await run("INSERT INTO chat_channels(id,workspace_id,kind,dm_key,created_by,created_at) VALUES(?,?,'direct',?,?,?)", channelId, b.workspaceId, key, user.id, Date.now());
  for (const person of people)
    await run("INSERT INTO chat_members(channel_id,user_id,added_by,joined_at) VALUES(?,?,?,?)", channelId, person, user.id, Date.now());
  chatsChanged([channelId]);
  return { id: channelId, created: true };
}

// ---- Messages ----

const MENTION = /<@([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})>/gi;
const PAGE_REF = /<#page:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?>/gi;
const CHANNEL_MENTION = /<!channel>/i;
export const textMentions = (text: string) => ({
  people: [...new Set([...text.matchAll(MENTION)].map((m) => m[1].toLowerCase()))].slice(0, CHAT_LIMITS.mentions),
  channel: CHANNEL_MENTION.test(text),
});
export const textPageRefs = (text: string) => [...new Set([...text.matchAll(PAGE_REF)].map((m) => m[1].toLowerCase()))].slice(0, 50);
// A message's text for a notification line: tokens as words – never a page
// title (the recipient may not be able to read it).
async function plainExcerpt(text: string) {
  const names = new Map<string, string>();
  for (const [, person] of text.matchAll(MENTION)) {
    const key = person.toLowerCase();
    if (!names.has(key)) names.set(key, (await one<{ name: string }>("SELECT name FROM users WHERE id=?", key))?.name || "?");
  }
  return notificationExcerpt(
    text
      .replace(MENTION, (_, person: string) => `@${names.get(person.toLowerCase())}`)
      .replace(/<!channel>/gi, "@channel")
      .replace(PAGE_REF, "📄")
      .replace(/[*_`~>#[\]]/g, ""),
  );
}

const reactionEmoji = z
  .string()
  .max(32)
  .regex(/^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|\p{Emoji_Modifier}|‍|️)+$/u, "Nur ein Emoji.");
// The ciphertext of an encrypted space's message, shaped like an encrypted
// title (lib/e2ee-server.ts): {"v":keyVersion,"d":base64}, nothing else.
const cipherText = z
  .string()
  .max(CHAT_LIMITS.cipher)
  .refine((value) => {
    try {
      const parsed = JSON.parse(value) as { v?: unknown; d?: unknown };
      return Number.isInteger(parsed.v) && typeof parsed.d === "string" && /^[A-Za-z0-9+/]*={0,2}$/.test(parsed.d) && Object.keys(parsed).length === 2;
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
  // (lib/chat-calls.ts): it may be empty, and it rings – everyone in a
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
  const text = (b.text || "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  if (!text && !attachments) fail(400, CHAT_TEXTS.empty);
  return { text, cipher: null, mentions: textMentions(text) };
}
const mentionsJson = (m: { people: string[]; channel: boolean }) => (m.people.length || m.channel ? JSON.stringify([...m.people, ...(m.channel ? ["channel"] : [])]) : null);
const storedMentions = (value: string | null): { people: string[]; channel: boolean } => {
  try {
    const list = value ? (JSON.parse(value) as string[]) : [];
    return { people: list.filter((v) => v !== "channel"), channel: list.includes("channel") };
  } catch {
    return { people: [], channel: false };
  }
};

// Files of the media library a message shows (no copy, like lib/file-links.ts):
// readable for the writer, of this workspace, not of an encrypted space and
// not behind a protection password or a journal PIN.
async function attachFiles(user: Identity, channel: ChatChannel, messageId: string, fileIds: string[]) {
  const { readableFile } = await import("./file-access");
  const { chatFileAttachable } = await import("./chat-files");
  let position = 0;
  for (const fileId of new Set(fileIds)) {
    // Uploaded into this conversation by the writer, not yet sent
    // (lib/chat-files.ts): shown by this message only.
    const chatFile = await chatFileAttachable(user, channel, fileId);
    if (chatFile === false) fail(400, CHAT_TEXTS.attachment);
    if (chatFile) {
      await run("INSERT INTO chat_attachments(message_id,file_id,position) VALUES(?,?,?) ON CONFLICT DO NOTHING", messageId, fileId, position++);
      continue;
    }
    let file: { id: string; page_id: string };
    try {
      file = await readableFile(user, fileId);
    } catch {
      return fail(400, CHAT_TEXTS.attachment);
    }
    const owner = await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id);
    if (!owner || owner.workspace_id !== channel.workspace_id || (await encryptedSpace(owner.space_id)) || (await pageShielded(owner.id))) fail(400, CHAT_TEXTS.attachment);
    await run("INSERT INTO chat_attachments(message_id,file_id,position) VALUES(?,?,?) ON CONFLICT DO NOTHING", messageId, file.id, position++);
  }
}

// The channel's rules for a new message (lib/chat-rules.ts): new messages
// and replies by the post rule (threads only: replies for everyone who
// writes there), @channel by its rule, slow mode for all but channel
// admins. A call's announcement follows the call rule instead (it was
// checked when the call started); a message sent later (lib/chat-extras.ts)
// is not slowed down.
async function requireRules(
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
    const last = await one<{ at: number | null }>("SELECT MAX(created_at) at FROM chat_messages WHERE channel_id=? AND author_id=?", channel.id, user.id);
    const wait = slowWait(rules, { base: true, editor: access.editor, admin: access.channelAdmin }, last?.at == null ? null : Number(last.at), options.now ?? Date.now());
    if (wait > 0) fail(429, slowModeText(wait));
  }
}
export { requireRules as requireChannelRules };

export async function sendMessage(user: Identity, input: unknown, options: { scheduled?: boolean } = {}) {
  const b = sendInput.parse(input);
  const { channel, access } = await requireChannel(user, b.channelId);
  await requirePost(user, channel, access);
  if (b.messageId) {
    const known = await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", b.messageId);
    if (known) {
      if (known.channel_id !== channel.id || known.author_id !== user.id) fail(409, "Diese Kennung ist bereits vergeben.");
      return { message: await messageView(user, channel, access, known) };
    }
  }
  let parent: ChatMessageRow | undefined;
  if (b.threadId) {
    parent = await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=? AND channel_id=?", b.threadId, channel.id);
    if (!parent || parent.deleted_at) fail(404, CHAT_TEXTS.messageNotFound);
    if (parent!.thread_id) fail(400, CHAT_TEXTS.threadDepth);
  }
  // A voice room's call is never announced (lib/chat-rules.ts announcesCall).
  if (b.call && !announcesCall(channelRules(channel))) fail(409, CHAT_TEXTS.voiceAnnounce);
  const callId = b.call ? await (await import("./chat-calls")).callToAnnounce(user, channel) : null;
  const stored = storedContent(access, b, (b.attachments?.length || 0) + (callId ? 1 : 0));
  await requireRules(user, channel, access, b, stored.mentions.channel, options);
  const now = Date.now();
  // The next number of the conversation; the row lock (PostgreSQL) or the
  // one writer (SQLite) keeps two messages from taking the same one.
  await run("UPDATE chat_channels SET last_seq=last_seq+1,last_message_at=? WHERE id=?", now, channel.id);
  const seq = Number((await one<{ last_seq: number }>("SELECT last_seq FROM chat_channels WHERE id=?", channel.id))!.last_seq);
  const messageId = b.messageId || id();
  await run(
    "INSERT INTO chat_messages(id,channel_id,seq,author_id,thread_id,also_channel,text,cipher,mentions,created_at,call_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    messageId,
    channel.id,
    seq,
    user.id,
    parent?.id ?? null,
    parent && b.alsoChannel ? 1 : 0,
    stored.text,
    stored.cipher,
    mentionsJson(stored.mentions),
    now,
    callId,
  );
  if (parent) await run("UPDATE chat_messages SET reply_count=reply_count+1,last_reply_at=? WHERE id=?", now, parent.id);
  // Counted for the monitoring (lib/comms-stats.ts): a message, and an
  // active conversation with its first message of the day.
  await (await import("./comms-stats")).noteChatMessage(channel.last_message_at, now).catch(() => {});
  if (b.attachments?.length) await attachFiles(user, channel, messageId, b.attachments);
  // One's own message is read.
  await markRead(user.id, channel.id, seq);
  const message = (await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", messageId))!;
  await notifyMessage(user, channel, message, stored.mentions, { parent, call: !!callId });
  // The call's announcement rings (lib/chat-calls.ts).
  if (callId) await (await import("./chat-calls")).ringForAnnouncement(user, channel, callId, stored.mentions.people);
  (await import("./chat-presence")).noteActive(user.id);
  // "… schreibt" ends with the message (lib/chat-typing.ts).
  (await import("./chat-typing")).stopTypingIn(user.id, channel.id);
  chatsChanged([channel.id]);
  return { message: await messageView(user, channel, access, message) };
}

// A message of an incoming webhook (#1234, lib/chat-webhooks.ts): no
// author – the webhook's name and emoji instead –, no mentions (its text is
// neutralised, lib/chat-webhook-format.ts) and none of the channel's rules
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
  await (await import("./comms-stats")).noteChatMessage(channel.last_message_at, now).catch(() => {});
  const message = (await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", messageId))!;
  await notifyMessage({ id: "", name: post.name } as Identity, channel, message, { people: [], channel: false }, { excerpt: post.summary });
  chatsChanged([channel.id]);
  return messageId;
}

// Own messages stay editable for good; an edit notifies only who it newly
// mentions.
export async function editMessage(user: Identity, input: unknown) {
  const b = z.object({ messageId: uuid, ...content }).parse(input);
  const { message, channel, access } = await requireMessage(user, b.messageId);
  if (message.author_id !== user.id) fail(403, CHAT_TEXTS.notOwn);
  if (message.deleted_at) fail(409, CHAT_TEXTS.deleted);
  await requirePost(user, channel, access);
  const hasFiles = !!(await one("SELECT 1 FROM chat_attachments WHERE message_id=?", message.id));
  const stored = storedContent(access, b, hasFiles ? 1 : 0);
  const before = storedMentions(message.mentions);
  if (stored.mentions.channel && !before.channel && channel.kind === "channel" && !access.channelMention) fail(403, CHAT_TEXTS.channelMention);
  await run("UPDATE chat_messages SET text=?,cipher=?,mentions=?,edited_at=? WHERE id=?", stored.text, stored.cipher, mentionsJson(stored.mentions), Date.now(), message.id);
  const fresh = { people: stored.mentions.people.filter((p) => !before.people.includes(p)), channel: stored.mentions.channel && !before.channel };
  const updated = (await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", message.id))!;
  await notifyMessage(user, channel, updated, fresh, { edit: true });
  chatsChanged([channel.id]);
  return { message: await messageView(user, channel, access, updated) };
}

// Deleting: one's own messages always, others' by who manages the space.
// The place stays ("Diese Nachricht wurde gelöscht"), the text, reactions,
// attachments and notifications go; its thread stays.
export async function deleteMessage(user: Identity, input: unknown) {
  const b = z.object({ messageId: uuid }).parse(input);
  const { message, channel, access } = await requireMessage(user, b.messageId);
  if (message.deleted_at) return { ok: true };
  const own = message.author_id === user.id && user.apiScope !== "read";
  // A webhook's message (lib/chat-webhooks.ts): also channel admins, who manage the webhooks.
  if (!own && !access.admin && !(message.webhook_id && access.channelAdmin)) fail(403, CHAT_TEXTS.noDelete);
  // Files uploaded into the conversation go with their message (lib/chat-files.ts).
  await (await import("./chat-files")).purgeChatFilesOfMessages([message.id]);
  await run("UPDATE chat_messages SET text=NULL,cipher=NULL,mentions=NULL,deleted_at=? WHERE id=?", Date.now(), message.id);
  await run("DELETE FROM chat_reactions WHERE message_id=?", message.id);
  await run("DELETE FROM chat_attachments WHERE message_id=?", message.id);
  await run("DELETE FROM chat_links WHERE message_id=?", message.id);
  await run("DELETE FROM notifications WHERE link=?", messageLink(channel.id, message.id));
  if (!own) await audit(user.id, "chat.delete.other", channel.id, message.id);
  chatsChanged([channel.id]);
  return { ok: true };
}

export async function reactToMessage(user: Identity, input: unknown) {
  const b = z.object({ messageId: uuid, emoji: reactionEmoji, on: z.boolean().default(true) }).parse(input);
  const { message, channel, access } = await requireMessage(user, b.messageId);
  if (message.deleted_at) fail(409, CHAT_TEXTS.deleted);
  await requirePost(user, channel, access);
  if (b.on) await run("INSERT INTO chat_reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", message.id, user.id, b.emoji, Date.now());
  else await run("DELETE FROM chat_reactions WHERE message_id=? AND user_id=? AND emoji=?", message.id, user.id, b.emoji);
  chatsChanged([channel.id]);
  return { reactions: (await reactionsOf(user, [message.id])).get(message.id) || [] };
}

// ---- Read state and notification level ----

async function markRead(userId: string, channelId: string, seq: number) {
  await run(
    `INSERT INTO chat_reads(channel_id,user_id,read_seq,updated_at) VALUES(?,?,?,?) ON CONFLICT(channel_id,user_id) DO UPDATE SET read_seq=${sql.greatest("chat_reads.read_seq", "excluded.read_seq")},updated_at=excluded.updated_at`,
    channelId,
    userId,
    seq,
    Date.now(),
  );
}
export async function readChannel(user: Identity, input: unknown) {
  const b = z.object({ channelId: uuid, seq: z.number().int().min(0).optional() }).parse(input);
  const { channel } = await requireChannel(user, b.channelId);
  await markRead(user.id, channel.id, Math.min(b.seq ?? channel.last_seq, channel.last_seq));
  if (!user.apiScope) (await import("./chat-presence")).noteActive(user.id);
  return { unread: await unreadOf(user.id, channel) };
}
const defaultLevel = (channel: Pick<ChatChannel, "kind">): NotifyLevel => (channel.kind === "direct" ? "all" : "mentions");
// chat.notify: the level (null: the default), or with `mutedUntil` muted
// for a while (a snooze, at most SNOOZE_MAX_MS; null ends it) – the level
// stays and applies again afterwards.
export async function setNotifyLevel(user: Identity, input: unknown, now = Date.now()) {
  const b = z
    .object({ channelId: uuid, level: z.enum(["all", "mentions", "muted"]).nullable().optional(), mutedUntil: z.number().int().nullable().optional() })
    .refine((v) => v.level !== undefined || v.mutedUntil !== undefined, "Ungültige Eingabe.")
    .parse(input);
  const { channel } = await requireChannel(user, b.channelId);
  if (b.mutedUntil != null && (b.mutedUntil <= now || b.mutedUntil > now + SNOOZE_MAX_MS)) fail(400, CHAT_TEXTS.snooze);
  await run("INSERT INTO chat_reads(channel_id,user_id,read_seq,updated_at) VALUES(?,?,0,?) ON CONFLICT(channel_id,user_id) DO NOTHING", channel.id, user.id, now);
  if (b.level !== undefined) await run("UPDATE chat_reads SET notify=?,updated_at=? WHERE channel_id=? AND user_id=?", b.level, now, channel.id, user.id);
  if (b.mutedUntil !== undefined) await run("UPDATE chat_reads SET muted_until=?,updated_at=? WHERE channel_id=? AND user_id=?", b.mutedUntil, now, channel.id, user.id);
  const row = (await one<{ notify: NotifyLevel | null; muted_until: number | null }>("SELECT notify,muted_until FROM chat_reads WHERE channel_id=? AND user_id=?", channel.id, user.id))!;
  const until = row.muted_until != null && Number(row.muted_until) > now ? Number(row.muted_until) : null;
  return { notify: row.notify ?? defaultLevel(channel), own: row.notify !== null, mutedUntil: until };
}
// The level that holds now for each of these people (a snooze mutes), and
// whether they left the public channel.
async function levelsOf(people: string[], channel: ChatChannel, now = Date.now()): Promise<(userId: string) => { level: NotifyLevel; left: boolean }> {
  type Row = { user_id: string; notify: NotifyLevel | null; muted_until: number | null; left_at: number | null };
  const rows = people.length
    ? await all<Row>(`SELECT user_id,notify,muted_until,left_at FROM chat_reads WHERE channel_id=? AND user_id IN ${sql.jsonValues()}`, channel.id, JSON.stringify(people))
    : [];
  const byPerson = new Map(rows.map((r) => [r.user_id, r]));
  return (userId) => {
    const row = byPerson.get(userId);
    const snoozed = row?.muted_until != null && Number(row.muted_until) > now;
    return { level: snoozed ? "muted" : (row?.notify ?? defaultLevel(channel)), left: row?.left_at != null && channel.kind === "channel" && !channel.private };
  };
}
// Messages one did not write after what one read: in the channel itself
// (replies only when also sent to the channel), not deleted.
const VISIBLE = "(m.thread_id IS NULL OR m.also_channel=1) AND m.deleted_at IS NULL";
type Unread = { messages: number; mentions: number };
const NOTHING_UNREAD: Unread = { messages: 0, mentions: 0 };
const MENTIONED = `CASE WHEN m.mentions LIKE ? OR m.mentions LIKE '%"channel"%' THEN 1 ELSE 0 END`;
async function unreadOf(userId: string, channel: ChatChannel): Promise<Unread> {
  const read = Number((await one<{ read_seq: number }>("SELECT read_seq FROM chat_reads WHERE channel_id=? AND user_id=?", channel.id, userId))?.read_seq || 0);
  if (read >= channel.last_seq) return NOTHING_UNREAD;
  const row = await one<{ n: number | string; m: number | string }>(
    `SELECT COUNT(*) n,SUM(${MENTIONED}) m FROM chat_messages m WHERE m.channel_id=? AND m.seq>? AND ${VISIBLE} AND (m.author_id IS NULL OR m.author_id<>?)`,
    `%"${userId}"%`,
    channel.id,
    read,
    userId,
  );
  return { messages: Number(row?.n || 0), mentions: Number(row?.m || 0) };
}
// The same for many conversations in one statement. Counted per conversation
// (not joined and grouped): PostgreSQL would read all messages of all of them.
async function unreadIn(userId: string, channelIds: string[]): Promise<Map<string, Unread>> {
  if (!channelIds.length) return new Map();
  const rows = await all<{ id: string; counts: string }>(
    `SELECT c.id,(SELECT COUNT(*)||' '||COALESCE(SUM(${MENTIONED}),0) FROM chat_messages m WHERE m.channel_id=c.id AND m.seq>COALESCE(r.read_seq,0) AND ${VISIBLE} AND (m.author_id IS NULL OR m.author_id<>?)) counts
     FROM chat_channels c LEFT JOIN chat_reads r ON r.channel_id=c.id AND r.user_id=? WHERE c.id IN ${sql.jsonValues()}`,
    `%"${userId}"%`,
    userId,
    userId,
    JSON.stringify(channelIds),
  );
  return new Map(
    rows.map((r) => {
      const [messages, mentions] = r.counts.split(" ").map(Number);
      return [r.id, { messages, mentions }];
    }),
  );
}

// ---- Notifications ----

export const messageLink = (channelId: string, messageId: string) => `#chat/${channelId}/${messageId}`;
// Whether a notification's chat link (messageLink) still leads to a message
// the person may read (push, lib/push.ts).
// A link to the conversation alone (a call's ring, lib/chat-calls.ts):
// whether the person may read it.
export async function chatLinkReadable(userId: string, link: string) {
  const [, channelId, messageId] = /^#chat\/([0-9a-f-]{36})(?:\/([0-9a-f-]{36}))?$/.exec(link) ?? [];
  if (!channelId) return false;
  if (messageId) {
    const message = await one<{ deleted_at: number | null }>("SELECT deleted_at FROM chat_messages WHERE id=? AND channel_id=?", messageId, channelId);
    if (!message || message.deleted_at) return false;
  }
  const channel = await channelRow(channelId);
  return !!channel && (await mayReadChannel(asUser(userId), channel));
}
async function forgetNotifications(channelId: string) {
  await run("DELETE FROM notifications WHERE link LIKE ?", `#chat/${channelId}/%`);
}
async function channelLabel(channel: ChatChannel) {
  // An encrypted name stays unread by the server: no label.
  if (channel.kind === "direct" || channel.name_cipher) return null;
  return channel.general ? "Allgemein" : channel.name;
}
// Where a chat message reaches these people: the inbox, push.
async function reachOf(people: string[]) {
  const rows = people.length
    ? await all<{ id: string; inbox: number | string; push: number | string }>(
        `SELECT u.id,CASE WHEN ${notificationOn("inbox", "u.id", "'chat'")} THEN 1 ELSE 0 END inbox,CASE WHEN ${notificationOn("push", "u.id", "'chat'")} THEN 1 ELSE 0 END push FROM users u WHERE u.id IN ${sql.jsonValues()}`,
        JSON.stringify(people),
      )
    : [];
  return new Map(rows.map((r) => [r.id, { inbox: !!Number(r.inbox), push: !!Number(r.push) }]));
}
async function notify(recipient: string, kind: "mention" | "chat", body: string, actor: Identity, subtype: "chat_mention" | "chat_message", channel: ChatChannel, message: ChatMessageRow, excerpt: string | null, reach?: { inbox: boolean; push: boolean }) {
  const label = await channelLabel(channel);
  const fields = notificationFields({ actorId: actor.id, subtype, params: { actor: actor.name, ...(label ? { channel: `#${label}` } : {}) }, excerpt });
  if (kind === "chat") {
    // Push only unless the person wants these in the inbox too (the study
    // reminder's way, lib/study-reminders.ts).
    if (!reach?.inbox && !reach?.push) return;
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,kind,link,push_only,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'chat',?,?,${NOTIFICATION_FIELD_VALUES})`,
      id(),
      recipient,
      body,
      messageLink(channel.id, message.id),
      reach.inbox ? null : 1,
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
  user: Identity,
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
  // Rights, levels and channels are read for all of them before the first
  // notification is written: afterwards nothing read before would count
  // (lib/read-memo.ts), and each person would be looked up on their own.
  const untold = (people: string[]) => [...new Set(people)].filter((person) => !told.has(person));
  // Mentions.
  // Personal mentions reach also who left a public channel; @channel not.
  const personal = new Set(mentions.people);
  const channelReaders = mentions.channel && channel.kind === "channel" ? untold(await readers(channel)) : [];
  const mentioned = new Set([...(await whoMayRead(channel, untold(mentions.people))), ...channelReaders]);
  const levelNow = await levelsOf([...mentioned], channel);
  for (const person of mentioned) {
    told.add(person);
    const { level, left } = levelNow(person);
    if (level === "muted" || (left && !personal.has(person))) continue;
    await notify(person, "mention", secret ? "Neue Nachricht" : label ? `${user.name} hat dich in „#${label}“ erwähnt` : `${user.name} hat dich im Chat erwähnt`, user, "chat_mention", channel, message, excerpt);
  }
  if (options.edit) return;
  // Every message: direct conversations and channels set to "all".
  const everyMessage =
    channel.kind === "direct"
      ? (await all<{ user_id: string }>("SELECT user_id FROM chat_members WHERE channel_id=?", channel.id)).map((r) => r.user_id)
      : (await all<{ user_id: string }>("SELECT user_id FROM chat_reads WHERE channel_id=? AND notify='all'", channel.id)).map((r) => r.user_id);
  const parentWriters = options.parent
    ? (
        await all<{ author_id: string }>(
          "SELECT DISTINCT author_id FROM chat_messages WHERE (id=? OR thread_id=?) AND author_id IS NOT NULL",
          options.parent.id,
          options.parent.id,
        )
      ).map((r) => r.author_id)
    : [];
  const always = new Set(everyMessage);
  const rest = await whoMayRead(channel, untold([...everyMessage, ...parentWriters]));
  const levels = await levelsOf(rest, channel),
    reach = await reachOf(rest);
  for (const person of rest) {
    told.add(person);
    const { level, left } = levels(person);
    const thread = !always.has(person);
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
    await notify(person, "chat", body, user, "chat_message", channel, message, excerpt, reach.get(person));
  }
}

// ---- Reading ----

export type ChatMessageView = {
  id: string;
  channelId: string;
  seq: number;
  author: { id: string; name: string } | null;
  text: string | null;
  cipher: string | null;
  threadId: string | null;
  alsoChannel: boolean;
  replyCount: number;
  lastReplyAt: number | null;
  createdAt: number;
  editedAt: number | null;
  deleted: boolean;
  reactions: { emoji: string; count: number; mine: boolean }[];
  // clip: a video clip (lib/clips.ts) – the player with its transcript.
  // width, height: of a picture, when they are known.
  attachments: { id: string; name: string; mime: string; size: number; url: string; clip?: true; width?: number; height?: number }[];
  links: { pageId: string; rowId: string | null }[];
  mayEdit: boolean;
  mayDelete: boolean;
  // The message announces this call of the conversation (#952).
  callId?: string;
  // Imported from Slack (lib/chat-slack-import.ts) by a writer without an
  // account here: their name there (author is null).
  importedAuthor?: string;
  // Posted by an incoming webhook (#1234, lib/chat-webhooks.ts; author is
  // null): the name and emoji it showed, and Slack's attachments as cards.
  webhook?: { name: string; icon: string | null; cards: WebhookCard[] };
};

async function reactionsOf(user: Identity, ids: string[]) {
  const out = new Map<string, { emoji: string; count: number; mine: boolean }[]>();
  if (!ids.length) return out;
  for (const r of await all<{ message_id: string; emoji: string; user_id: string }>(
    `SELECT message_id,emoji,user_id FROM chat_reactions WHERE message_id IN ${sql.jsonValues()} ORDER BY created_at,user_id`,
    JSON.stringify(ids),
  )) {
    const list = out.get(r.message_id) ?? out.set(r.message_id, []).get(r.message_id)!;
    const entry = list.find((e) => e.emoji === r.emoji) ?? list[list.push({ emoji: r.emoji, count: 0, mine: false }) - 1];
    entry.count++;
    if (r.user_id === user.id) entry.mine = true;
  }
  return out;
}
async function messageViews(user: Identity, channel: ChatChannel, access: ChatAccess, rows: ChatMessageRow[]): Promise<ChatMessageView[]> {
  const ids = rows.map((r) => r.id);
  const reactions = await reactionsOf(user, ids);
  const files = ids.length
    ? await all<{ message_id: string; id: string; name: string; mime: string; size: number; deleted_at: string | null; width: number | null; height: number | null }>(
        `SELECT a.message_id,f.id,f.name,f.mime,f.size,f.deleted_at,f.width,f.height FROM chat_attachments a JOIN files f ON f.id=a.file_id WHERE a.message_id IN ${sql.jsonValues()} ORDER BY a.position`,
        JSON.stringify(ids),
      )
    : [];
  const clips = await (await import("./clips")).clipIds(files.filter((f) => (f.mime || "").startsWith("video/")).map((f) => f.id));
  const links = ids.length
    ? await all<{ message_id: string; page_id: string; row_id: string | null }>(`SELECT message_id,page_id,row_id FROM chat_links WHERE message_id IN ${sql.jsonValues()} ORDER BY created_at`, JSON.stringify(ids))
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
    if (!names.has(userId)) names.set(userId, (await one<{ name: string }>("SELECT name FROM users WHERE id=?", userId))?.name || "Gelöschtes Konto");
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
        .map((f) => ({ id: f.id, name: f.name || "Datei", mime: f.mime || "application/octet-stream", size: Number(f.size || 0), url: `/api/files/${f.id}`, ...(clips.has(f.id) ? { clip: true as const } : {}), ...(f.width && f.height ? { width: f.width, height: f.height } : {}) })),
      links: shownLinks,
      mayEdit: mine && !m.deleted_at && access.post,
      mayDelete: !m.deleted_at && ((mine && user.apiScope !== "read") || access.admin || (!!m.webhook_id && access.channelAdmin)),
      ...(m.call_id && !m.deleted_at ? { callId: m.call_id } : {}),
      ...(!m.author_id && m.import_author ? { importedAuthor: m.import_author } : {}),
      ...(m.webhook_name ? { webhook: { name: m.webhook_name, icon: m.webhook_icon ?? null, cards: m.deleted_at ? [] : storedCards(m.webhook_cards) } } : {}),
    });
  }
  return out;
}
const messageView = async (user: Identity, channel: ChatChannel, access: ChatAccess, row: ChatMessageRow) => (await messageViews(user, channel, access, [row]))[0];

// The people and pages the messages refer to, as this reader may see them:
// a page's title only when the reader may open it (not behind a journal
// PIN, a protection password or end-to-end encryption); null otherwise.
async function refsOf(user: Identity, workspaceId: string, messages: ChatMessageView[]) {
  const people = new Set<string>();
  const pages = new Set<string>();
  for (const m of messages) {
    if (!m.text) continue;
    for (const p of textMentions(m.text).people) people.add(p);
    for (const p of textPageRefs(m.text)) pages.add(p);
  }
  const users: Record<string, string | null> = {};
  for (const person of people) users[person] = (await one<{ name: string }>("SELECT name FROM users WHERE id=?", person))?.name ?? null;
  const pageRefs: Record<string, { title: string; icon: string; kind: string } | null> = {};
  if (pages.size) {
    const locked = await lockedPageIds(user, workspaceId);
    for (const pageId of pages) {
      const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
      pageRefs[pageId] =
        page && page.workspace_id === workspaceId && !page.deleted_at && !locked.has(page.id) && (await pageRole(user, page))
          ? { title: page.title, icon: page.icon || "", kind: page.kind }
          : null;
    }
  }
  return { users, pages: pageRefs };
}

export type ChannelSummary = {
  id: string;
  workspaceId: string;
  kind: "channel" | "direct";
  spaceId: string | null;
  name: string | null;
  general: boolean;
  topic: string | null;
  private: boolean;
  archived: boolean;
  encrypted: boolean;
  members?: { id: string; name: string }[];
  lastSeq: number;
  // Up to which message this person read.
  readSeq: number;
  lastMessageAt: number | null;
  unread: number;
  mentions: number;
  notify: NotifyLevel;
  notifyOwn: boolean;
  mayPost: boolean;
  mayManage: boolean;
  mayDelete: boolean;
  // Schema 171: an encrypted channel's name (decrypted in the browser).
  nameCipher?: string | null;
  // Direct conversations: up to which message the others read (only for a
  // person who shows read receipts, only of people who do).
  receipts?: { userId: string; seq: number }[];
  // Schema 185 (lib/chat-rules.ts): the channel's icon and description,
  // its linked page (only when this person may read it: null otherwise),
  // its rules, and what this person may do by them.
  icon: string | null;
  description: string | null;
  linkedPage: { id: string; title: string | null; icon: string; kind: string } | null;
  rules: ChannelRules;
  // Whether this person is in the conversation (false: left a public channel).
  joined: boolean;
  // Muted until then (a snooze; null: not snoozed).
  mutedUntil: number | null;
  mayPostTop: boolean;
  mayReply: boolean;
  mayAlsoChannel: boolean;
  mayMentionChannel: boolean;
  mayCall: boolean;
  // A channel admin: changes the rules (rules, private, retention, admins).
  mayAdmin: boolean;
  // Schema 187: a voice room (rules.voice) and who is in its call now
  // (the call's people, lib/chat-calls.ts voiceRoomPeople; empty when
  // nobody is). Only for voice rooms.
  voicePeople?: { id: string; name: string }[];
};
// The channel's linked page as this reader may see it (lib/chat-settings.ts).
async function linkedPageFor(user: Identity, channel: ChatChannel): Promise<ChannelSummary["linkedPage"]> {
  if (!channel.linked_page_id) return null;
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", channel.linked_page_id);
  if (!page || page.deleted_at || page.workspace_id !== channel.workspace_id || !(await pageRole(user, page))) return null;
  // Behind a journal PIN or a protection password: not shown either.
  if ((await lockedPageIds(user, channel.workspace_id)).has(page.id)) return null;
  // An encrypted title stays in the browser (the client knows it).
  const encrypted = !!(await encryptedSpace(page.space_id));
  return { id: page.id, title: encrypted ? null : page.title, icon: encrypted ? "" : page.icon || "", kind: page.kind };
}
type ReadState = { read_seq: number; notify: NotifyLevel | null; muted_until: number | null; left_at: number | null };
const readStates = async (userId: string) =>
  new Map((await all<ReadState & { channel_id: string }>("SELECT channel_id,read_seq,notify,muted_until,left_at FROM chat_reads WHERE user_id=?", userId)).map((r) => [r.channel_id, r]));
// What summary() asks the database for each conversation, for many of them
// asked at once (listChannels).
type Looked = { reads: Map<string, ReadState>; unread: Map<string, Unread>; members: Map<string, { id: string; name: string }[]>; receipts: Map<string, NonNullable<ChannelSummary["receipts"]>> | undefined };
async function lookUp(userId: string, channels: ChatChannel[], reads: Map<string, ReadState>): Promise<Looked> {
  const closed = channels.filter((c) => c.kind === "direct" || c.private).map((c) => c.id);
  const people = closed.length
    ? await all<{ channel_id: string; id: string; name: string }>(
        `SELECT c.channel_id,u.id,u.name FROM chat_members c JOIN users u ON u.id=c.user_id WHERE c.channel_id IN ${sql.jsonValues()} ORDER BY lower(u.name),u.id`,
        JSON.stringify(closed),
      )
    : [];
  const members = new Map<string, { id: string; name: string }[]>(closed.map((channelId) => [channelId, []]));
  for (const p of people) members.get(p.channel_id)!.push({ id: p.id, name: p.name });
  const direct = channels.filter((c) => c.kind === "direct").map((c) => c.id);
  return {
    reads,
    unread: await unreadIn(
      userId,
      channels.filter((c) => Number(c.last_seq) > Number(reads.get(c.id)?.read_seq ?? 0)).map((c) => c.id),
    ),
    members,
    receipts: direct.length ? await (await import("./chat-extras")).readReceiptsIn(userId, direct) : undefined,
  };
}
async function summary(user: Identity, channel: ChatChannel, access: ChatAccess, looked?: Looked): Promise<ChannelSummary> {
  const read = looked
    ? looked.reads.get(channel.id)
    : await one<ReadState>("SELECT read_seq,notify,muted_until,left_at FROM chat_reads WHERE channel_id=? AND user_id=?", channel.id, user.id);
  const own = read?.notify ?? null;
  const mutedUntil = read?.muted_until != null && Number(read.muted_until) > Date.now() ? Number(read.muted_until) : null;
  const unread = looked ? (looked.unread.get(channel.id) ?? NOTHING_UNREAD) : await unreadOf(user.id, channel);
  return {
    id: channel.id,
    workspaceId: channel.workspace_id,
    kind: channel.kind,
    spaceId: channel.space_id,
    name: channel.name,
    general: !!channel.general,
    topic: channel.topic,
    private: !!channel.private,
    archived: !!channel.archived_at,
    encrypted: access.encrypted,
    ...(channel.kind === "direct" || channel.private ? { members: looked?.members.get(channel.id) ?? (await memberList(channel.id)) } : {}),
    lastSeq: Number(channel.last_seq),
    readSeq: Number(read?.read_seq ?? 0),
    lastMessageAt: channel.last_message_at === null ? null : Number(channel.last_message_at),
    unread: unread.messages,
    mentions: unread.mentions,
    notify: own ?? defaultLevel(channel),
    notifyOwn: own !== null,
    mayPost: access.post && !channel.archived_at,
    mayManage: access.manage && channel.kind === "channel",
    mayDelete: access.admin && channel.kind === "channel" && !channel.general,
    ...(channel.name_cipher ? { nameCipher: channel.name_cipher } : {}),
    ...(channel.kind === "direct" ? { receipts: looked ? looked.receipts && (looked.receipts.get(channel.id) ?? []) : await (await import("./chat-extras")).readReceipts(user.id, channel) } : {}),
    icon: channel.icon ?? null,
    description: channel.description ?? null,
    linkedPage: await linkedPageFor(user, channel),
    rules: channelRules(channel),
    joined: !(channel.kind === "channel" && !channel.private && read?.left_at != null),
    mutedUntil,
    mayPostTop: access.top && !channel.archived_at,
    mayReply: access.reply && !channel.archived_at,
    mayAlsoChannel: access.also && !channel.archived_at,
    mayMentionChannel: access.channelMention,
    mayCall: access.call && !channel.archived_at,
    mayAdmin: access.channelAdmin && channel.kind === "channel",
    ...(channel.kind === "channel" && channel.voice ? { voicePeople: await (await import("./chat-calls")).voiceRoomPeople(channel.id) } : {}),
  };
}

// GET /api/chat/channels: the conversations of the workspace this person
// may read – the channels of the spaces (each space's "Allgemein" made
// when chat is on) and the direct conversations – with unread counts.
// `only`: these conversations alone (what a live signal named), with all of
// them in the list's order as [id, last message, read up to]: a tab puts
// them in their place, drops what the person no longer reads, and sees what
// else changed (read on another device).
export type ChannelPlace = [id: string, lastSeq: number, readSeq: number];
const CHANNELS_ORDER = "ORDER BY kind,general DESC,lower(COALESCE(name,'')),created_at,id";
export async function listChannels(user: Identity, workspaceId: string, only?: string[]) {
  return await withReadMemo(async () => {
    await requireChatPerson(user, uuid.parse(workspaceId));
    const enabled = await chatEnabled(workspaceId);
    const channelRows = async () => await all<ChatChannel>(`SELECT * FROM chat_channels WHERE workspace_id=? ${CHANNELS_ORDER}`, workspaceId);
    let rows = await channelRows();
    if (enabled && user.apiScope !== "read") {
      const made = new Set(rows.filter((c) => c.general).map((c) => c.space_id));
      let fresh = false;
      for (const space of await all<Space>("SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", workspaceId)) {
        if (made.has(space.id) || !(await spaceRole(user, space))) continue;
        await ensureGeneral(space);
        fresh = true;
      }
      if (fresh) rows = await channelRows();
    }
    await primeStanding(user.id, rows);
    const readable: ChatChannel[] = [];
    for (const channel of rows) if (await mayReadChannel(user, channel)) readable.push(channel);
    const last = (c: ChatChannel) => Number(c.last_message_at ?? 0);
    const ordered = [...readable.filter((c) => c.kind !== "direct"), ...readable.filter((c) => c.kind === "direct").sort((a, b) => last(b) - last(a))];
    const asked = only ? ordered.filter((c) => only.includes(c.id)) : ordered;
    const reads = await readStates(user.id);
    const looked = await lookUp(user.id, asked, reads);
    const channels: ChannelSummary[] = [];
    const direct: ChannelSummary[] = [];
    for (const channel of asked) (channel.kind === "direct" ? direct : channels).push(await summary(user, channel, await chatAccess(user, channel), looked));
    const retention = (await one<{ chat_retention_days: number | null }>("SELECT chat_retention_days FROM workspaces WHERE id=?", workspaceId))?.chat_retention_days ?? null;
    // "Anzeigen, wenn ich schreibe" (lib/chat-typing.ts).
    const showTyping = await (await import("./chat-typing")).typingShown(user.id);
    return { enabled, retentionDays: retention === null ? null : Number(retention), showTyping, channels, direct, ...(only ? { order: ordered.map((c): ChannelPlace => [c.id, Number(c.last_seq), Number(reads.get(c.id)?.read_seq ?? 0)]) } : {}) };
  });
}
// The conversations with unread messages that notify, across the person's
// workspaces, newest first (the app's "Chat" widget, #1158): `count` as the
// sidebar's badge counts it (lib/chat-client.ts badgeOf – every unread
// message of a direct conversation or a channel set to "all", the mentions
// otherwise, nothing while muted), the newest unread message's writer and
// its text as a line – none for an end-to-end encrypted conversation or
// message (the server has no plaintext). Only conversations the person may
// read; an encrypted channel's name stays a flag.
export type UnreadConversation = {
  id: string;
  kind: "channel" | "direct";
  general: boolean;
  name: string | null;
  nameEncrypted: boolean;
  members: string[];
  encrypted: boolean;
  count: number;
  sender: string | null;
  text: string | null;
  at: number;
};
export async function unreadConversations(user: Identity, now = Date.now()): Promise<UnreadConversation[]> {
  const out: UnreadConversation[] = [];
  const workspaces = await all<{ workspace_id: string }>("SELECT workspace_id FROM members WHERE user_id=?", user.id);
  for (const { workspace_id } of workspaces) {
    if (!(await chatRole(user, workspace_id))) continue;
    const rows = await all<ChatChannel & { read_seq: number | null; notify: NotifyLevel | null; muted_until: number | null; left_at: number | null }>(
      `SELECT c.*,r.read_seq,r.notify,r.muted_until,r.left_at FROM chat_channels c LEFT JOIN chat_reads r ON r.channel_id=c.id AND r.user_id=?
       WHERE c.workspace_id=? AND c.last_seq>COALESCE(r.read_seq,0) ORDER BY c.last_message_at DESC LIMIT 200`,
      user.id,
      workspace_id,
    );
    for (const channel of rows) {
      const level = channel.notify ?? defaultLevel(channel);
      if (level === "muted" || (channel.muted_until != null && Number(channel.muted_until) > now)) continue;
      const access = await chatAccess(user, channel);
      if (!access.read) continue;
      const unread = await unreadOf(user.id, channel);
      const left = channel.kind === "channel" && !channel.private && channel.left_at != null;
      const count = left || channel.archived_at || (channel.kind !== "direct" && level !== "all") ? unread.mentions : unread.messages;
      if (count <= 0) continue;
      const read = Number(channel.read_seq || 0);
      const newest = await one<ChatMessageRow & { author_name: string | null }>(
        `SELECT m.*,u.name author_name FROM chat_messages m LEFT JOIN users u ON u.id=m.author_id
         WHERE m.channel_id=? AND m.seq>? AND ${VISIBLE} AND (m.author_id IS NULL OR m.author_id<>?) ORDER BY m.seq DESC LIMIT 1`,
        channel.id,
        read,
        user.id,
      );
      const secret = access.encrypted || !!newest?.cipher;
      out.push({
        id: channel.id,
        kind: channel.kind,
        general: !!channel.general,
        name: channel.name_cipher ? null : channel.name,
        nameEncrypted: !!channel.name_cipher,
        members: channel.kind === "direct" ? (await memberList(channel.id)).filter((m) => m.id !== user.id).map((m) => m.name) : [],
        encrypted: access.encrypted,
        count,
        sender: newest ? newest.author_name || newest.import_author || newest.webhook_name || null : null,
        text: !secret && newest ? (newest.text ? await plainExcerpt(newest.text) : newest.webhook_cards ? notificationExcerpt(cardsPlainText(storedCards(newest.webhook_cards))) : null) : null,
        at: Number(newest?.created_at ?? channel.last_message_at ?? 0),
      });
    }
  }
  return out.sort((a, b) => b.at - a.at);
}
export async function channelInfo(user: Identity, channelId: string) {
  const { channel, access } = await requireChannel(user, channelId);
  return await summary(user, channel, access);
}

// GET /api/chat/messages: a page of the conversation's messages (replies
// only when also sent to the channel), oldest first. `before`: older than
// this number (scrolling back; none: the latest), `after`: newer than it
// (catching up after a live signal).
export async function channelMessages(user: Identity, input: { channelId: string; before?: number; after?: number; limit?: number }) {
  const { channel, access } = await requireChannel(user, input.channelId);
  const limit = Math.min(Math.max(1, Math.floor(input.limit ?? 50)), CHAT_LIMITS.page);
  const rows =
    input.after !== undefined
      ? await all<ChatMessageRow>(`SELECT m.* FROM chat_messages m WHERE m.channel_id=? AND m.seq>? AND (m.thread_id IS NULL OR m.also_channel=1) ORDER BY m.seq LIMIT ?`, channel.id, input.after, limit + 1)
      : (
          await all<ChatMessageRow>(
            `SELECT m.* FROM chat_messages m WHERE m.channel_id=? AND m.seq<? AND (m.thread_id IS NULL OR m.also_channel=1) ORDER BY m.seq DESC LIMIT ?`,
            channel.id,
            input.before ?? Number.MAX_SAFE_INTEGER,
            limit + 1,
          )
        ).reverse();
  const more = rows.length > limit;
  const page = input.after !== undefined ? rows.slice(0, limit) : rows.slice(rows.length > limit ? 1 : 0);
  const messages = await messageViews(user, channel, access, page);
  return {
    channel: await summary(user, channel, access),
    messages,
    refs: await refsOf(user, channel.workspace_id, messages),
    pinned: await (await import("./chat-extras")).pinnedIds(channel.id),
    // More before the first (scrolling back) or after the last (catching up).
    ...(input.after !== undefined ? { hasNewer: more } : { hasOlder: more }),
  };
}

// GET /api/chat/pins: the pinned messages, wherever in the history or in a
// thread they are, oldest first.
export async function pinnedMessages(user: Identity, channelId: string) {
  const { channel, access } = await requireChannel(user, channelId);
  const ids = await (await import("./chat-extras")).pinnedIds(channel.id);
  const rows = await all<ChatMessageRow>(`SELECT * FROM chat_messages WHERE id IN ${sql.jsonValues()} ORDER BY seq`, JSON.stringify(ids));
  return { messages: await messageViews(user, channel, access, rows) };
}

// GET /api/chat/thread: a message with all its replies.
export async function threadMessages(user: Identity, messageId: string) {
  const { message, channel, access } = await requireMessage(user, messageId);
  const parent = message.thread_id ? await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", message.thread_id) : message;
  if (!parent) fail(404, CHAT_TEXTS.messageNotFound);
  const replies = await all<ChatMessageRow>("SELECT * FROM chat_messages WHERE thread_id=? ORDER BY seq LIMIT 1000", parent!.id);
  const views = await messageViews(user, channel, access, [parent!, ...replies]);
  return { channel: await summary(user, channel, access), parent: views[0], replies: views.slice(1), refs: await refsOf(user, channel.workspace_id, views) };
}

// GET /api/chat/search: messages with these words in the conversations the
// person may read – never of an end-to-end encrypted space (there is no
// text on the server), never deleted ones. Newest first.
export async function searchChat(user: Identity, workspaceId: string, query: string, limit = 30) {
  await requireChatPerson(user, uuid.parse(workspaceId));
  const words = query.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200).split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return { results: [] };
  const conversations: ChatChannel[] = [];
  for (const channel of await all<ChatChannel>("SELECT * FROM chat_channels WHERE workspace_id=?", workspaceId)) {
    const access = await chatAccess(user, channel);
    if (access.read && !access.encrypted) conversations.push(channel);
  }
  if (!conversations.length) return { results: [] };
  const rows = await all<ChatMessageRow>(
    // The text, or the transcript of a video clip it carries (lib/clips.ts).
    `SELECT m.* FROM chat_messages m WHERE m.channel_id IN ${sql.jsonValues()} AND m.deleted_at IS NULL AND m.text IS NOT NULL AND ((${words.map(() => `${sql.instr("lower(m.text || ' ' || COALESCE(m.webhook_cards,''))", "lower(?)")}>0`).join(" AND ")}) OR EXISTS(SELECT 1 FROM chat_attachments a JOIN video_clips v ON v.file_id=a.file_id JOIN file_texts t ON t.file_id=a.file_id WHERE a.message_id=m.id AND ${words.map(() => `${sql.instr("lower(t.text)", "lower(?)")}>0`).join(" AND ")})) ORDER BY m.created_at DESC,m.id LIMIT ?`,
    JSON.stringify(conversations.map((c) => c.id)),
    ...words,
    ...words,
    Math.min(Math.max(1, limit), 100),
  );
  const byId = new Map(conversations.map((c) => [c.id, c]));
  const results = [];
  for (const row of rows) {
    const channel = byId.get(row.channel_id)!;
    const name = (await one<{ name: string }>("SELECT name FROM users WHERE id=?", row.author_id))?.name ?? row.import_author ?? row.webhook_name ?? null;
    results.push({
      messageId: row.id,
      channelId: channel.id,
      threadId: row.thread_id,
      kind: channel.kind,
      spaceId: channel.space_id,
      channelName: channel.general ? null : channel.name,
      general: !!channel.general,
      author: name,
      createdAt: Number(row.created_at),
      snippet: (row.text ? await plainExcerpt(row.text) : notificationExcerpt(cardsPlainText(storedCards(row.webhook_cards)))) ?? "",
    });
  }
  return { results };
}

// ---- From a message: a task (record) or a page ----

async function plainMessage(user: Identity, messageId: unknown) {
  const found = await requireMessage(user, messageId);
  if (found.message.deleted_at) fail(409, CHAT_TEXTS.deleted);
  if (found.access.encrypted || found.message.text === null) fail(409, "Für verschlüsselte Seiten nicht verfügbar.");
  await requireModuleIn("chat", found.channel.workspace_id);
  return found;
}
// The message's text with references as plain words (a page's title only
// when this person may read it).
export async function readableText(user: Identity, workspaceId: string, text: string) {
  const view = { text } as ChatMessageView;
  const refs = await refsOf(user, workspaceId, [view]);
  return text
    .replace(MENTION, (_, person: string) => `@${refs.users[person.toLowerCase()] ?? "?"}`)
    .replace(/<!channel>/gi, "@channel")
    .replace(PAGE_REF, (_, pageId: string) => refs.pages[pageId.toLowerCase()]?.title ?? "📄");
}
const backLink = (channelId: string, messageId: string) => `<p><a href="/${messageLink(channelId, messageId)}">Aus dem Chat</a></p>`;

// chat.toTask: a record in a database the person may add to (by default
// their capture database, lib/capture.ts) with the message as its text and
// a link back.
export async function messageToTask(user: Identity, input: unknown) {
  const b = z.object({ messageId: uuid, databaseId: uuid.optional(), title: z.string().trim().max(300).optional() }).parse(input);
  const { message, channel } = await plainMessage(user, b.messageId);
  const { captureRecord } = await import("./capture");
  let databaseId = b.databaseId;
  if (!databaseId)
    databaseId = (await one<{ page_id: string }>("SELECT page_id FROM capture_targets WHERE user_id=? AND workspace_id=?", user.id, channel.workspace_id))?.page_id;
  if (!databaseId) fail(400, "Wähle eine Datenbank für die Aufgabe.");
  const database = await one<Page>("SELECT * FROM pages WHERE id=?", databaseId!);
  if (!database || database.workspace_id !== channel.workspace_id) fail(404, "Seite nicht gefunden.");
  const text = await readableText(user, channel.workspace_id, message.text!);
  const created = await captureRecord(user, { pageId: databaseId!, title: b.title || undefined, text, article: backLink(channel.id, message.id) });
  await run(
    "INSERT INTO chat_links(message_id,page_id,row_id,created_by,created_at) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING",
    message.id,
    created.id,
    created.rowId,
    user.id,
    Date.now(),
  );
  chatsChanged([channel.id]);
  return { pageId: created.id, rowId: created.rowId };
}
// chat.toPage: a document with the message as its content and a link back.
export async function messageToPage(user: Identity, input: unknown) {
  const b = z.object({ messageId: uuid, spaceId: uuid.optional(), parentId: uuid.optional(), title: z.string().trim().min(1).max(300).optional() }).parse(input);
  const { message, channel } = await plainMessage(user, b.messageId);
  const spaceId = b.spaceId ?? channel.space_id;
  if (!spaceId) fail(400, "Wähle einen Bereich für die Seite.");
  const text = await readableText(user, channel.workspace_id, message.text!);
  const title = b.title || text.split("\n")[0].replace(/[#*_`>~]/g, "").trim().slice(0, 120) || "Aus dem Chat";
  const { command } = await import("./api");
  const created = (await command(user, { action: "page.create", workspaceId: channel.workspace_id, spaceId, ...(b.parentId ? { parentId: b.parentId } : {}), title, kind: "document" }, true)) as { id: string };
  const { markdownToHtml } = await import("./markdown-import");
  const { storedDocument } = await import("./document-server");
  const stored = storedDocument(`${markdownToHtml(text)}${backLink(channel.id, message.id)}`);
  await run(
    "INSERT INTO documents(page_id,state,html) VALUES(?,?,?) ON CONFLICT(page_id) DO UPDATE SET state=excluded.state,html=excluded.html",
    created.id,
    stored.state,
    stored.html,
  );
  await run("INSERT INTO chat_links(message_id,page_id,row_id,created_by,created_at) VALUES(?,?,NULL,?,?) ON CONFLICT DO NOTHING", message.id, created.id, user.id, Date.now());
  chatsChanged([channel.id]);
  return { pageId: created.id };
}

// ---- Retention ----

// chat.retention: the workspace's owners keep messages for this many days
// (null: for good, the default); older ones are deleted by
// pruneChatMessages (the retention worker, lib/version-history.ts).
export async function setChatRetention(user: Identity, input: unknown) {
  const b = z.object({ workspaceId: uuid, days: z.number().int().min(1).max(CHAT_LIMITS.retentionMax).nullable() }).parse(input);
  const role = await requireChatPerson(user, b.workspaceId);
  if (role !== "owner") fail(403, CHAT_TEXTS.retentionOwners);
  await run("UPDATE workspaces SET chat_retention_days=? WHERE id=?", b.days, b.workspaceId);
  await audit(user.id, "chat.retention", b.workspaceId, b.days === null ? "unlimited" : `${b.days}`);
  return { retentionDays: b.days };
}
// GET /api/chat/retention: how long the workspace keeps messages, and
// whether this person may change it (its owners).
export async function chatRetention(user: Identity, workspaceId: string) {
  const role = await requireChatPerson(user, workspaceId);
  const days = (await one<{ chat_retention_days: number | null }>("SELECT chat_retention_days FROM workspaces WHERE id=?", workspaceId))?.chat_retention_days ?? null;
  return { retentionDays: days === null ? null : Number(days), mayChange: role === "owner" && user.apiScope !== "read" };
}
// Deletes what is older than its conversation keeps – the workspace's
// retention, or a channel's own when shorter (schema 185,
// lib/chat-rules.ts effectiveRetention): a message with its thread once
// the thread's last reply is that old too; older replies of a thread that
// goes on on their own. Their notifications go with them. Returns how many
// messages went.
export async function pruneChatMessages(now = Date.now()) {
  let removed = 0;
  // Conversations by the days they keep.
  const byDays = new Map<number, string[]>();
  for (const c of await all<{ id: string; w: number | null; c: number | null }>(
    "SELECT c.id,w.chat_retention_days w,c.retention_days c FROM chat_channels c JOIN workspaces w ON w.id=c.workspace_id WHERE w.chat_retention_days IS NOT NULL OR c.retention_days IS NOT NULL",
  )) {
    const days = effectiveRetention(c.w === null ? null : Number(c.w), c.c === null ? null : Number(c.c));
    if (days !== null) byDays.set(days, [...(byDays.get(days) ?? []), c.id]);
  }
  let shortest = 0;
  for (const [days, channels] of byDays) {
    shortest = shortest ? Math.min(shortest, days) : days;
    const cut = now - days * 86_400_000;
    const list = JSON.stringify(channels);
    let here = 0;
    const replies = await all<{ thread_id: string }>(
      `SELECT DISTINCT thread_id FROM chat_messages WHERE channel_id IN ${sql.jsonValues()} AND thread_id IS NOT NULL AND created_at<?`,
      list,
      cut,
    );
    here += Number((await run(`DELETE FROM chat_messages WHERE channel_id IN ${sql.jsonValues()} AND thread_id IS NOT NULL AND created_at<?`, list, cut)).changes);
    here += Number(
      (await run(`DELETE FROM chat_messages WHERE channel_id IN ${sql.jsonValues()} AND thread_id IS NULL AND created_at<? AND COALESCE(last_reply_at,0)<?`, list, cut, cut)).changes,
    );
    for (const { thread_id } of replies)
      await run("UPDATE chat_messages SET reply_count=(SELECT COUNT(*) FROM chat_messages r WHERE r.thread_id=chat_messages.id) WHERE id=?", thread_id);
    if (here) chatsChanged(channels);
    removed += here;
  }
  if (removed) {
    await run(
      "DELETE FROM notifications WHERE link LIKE '#chat/%/%' AND NOT EXISTS(SELECT 1 FROM chat_messages m WHERE notifications.link='#chat/'||m.channel_id||'/'||m.id)",
    );
    // Files uploaded into the conversations go with their messages: those
    // no message shows any more, older than the shortest retention.
    if (shortest) await (await import("./chat-files")).sweepChatFiles(now, now - shortest * 86_400_000);
  }
  return removed;
}

// ---- Files ----

// Whether the person may read a file because a message they may read shows
// it (lib/file-access.ts through lib/file-links.ts readableThroughLink).
export async function readableThroughChat(user: Identity, fileId: string, ownerPageId: string) {
  const uses = await all<ChatChannel>(
    "SELECT DISTINCT c.* FROM chat_attachments a JOIN chat_messages m ON m.id=a.message_id JOIN chat_channels c ON c.id=m.channel_id WHERE a.file_id=? AND m.deleted_at IS NULL LIMIT 50",
    fileId,
  );
  if (!uses.length) return false;
  const owner = await one<Page>("SELECT * FROM pages WHERE id=?", ownerPageId);
  if (!owner || (await encryptedSpace(owner.space_id)) || (await pageShielded(owner.id))) return false;
  for (const channel of uses) if (channel.workspace_id === owner.workspace_id && (await mayReadChannel(user, channel))) return true;
  return false;
}

// ---- Export (workspace archive, lib/archive.ts) ----

// The channels of the spaces the exporter may read, with their messages
// (not of encrypted spaces, not direct conversations – those are
// personal). Not imported again (Slack exports are, lib/chat-slack-import.ts).
export async function chatArchive(user: Identity, workspaceId: string) {
  if (!(await chatRole(user, workspaceId))) return undefined;
  const channels = [];
  for (const channel of await all<ChatChannel>("SELECT * FROM chat_channels WHERE workspace_id=? AND kind='channel' ORDER BY created_at,id", workspaceId)) {
    const access = await chatAccess(user, channel);
    if (!access.read || access.encrypted) continue;
    const messages = await all<ChatMessageRow & { author: string | null }>(
      "SELECT m.*,COALESCE(u.name,m.import_author,m.webhook_name) author FROM chat_messages m LEFT JOIN users u ON u.id=m.author_id WHERE m.channel_id=? AND m.deleted_at IS NULL ORDER BY m.seq",
      channel.id,
    );
    const files = await (await import("./chat-files")).chatArchiveFiles(messages.map((m) => m.id));
    channels.push({
      id: channel.id,
      spaceId: channel.space_id,
      name: channel.general ? null : channel.name,
      general: !!channel.general,
      topic: channel.topic,
      private: !!channel.private,
      archived: !!channel.archived_at,
      messages: messages.map((m) => ({
        id: m.id,
        author: m.author,
        text: m.webhook_cards ? [m.text, cardsPlainText(storedCards(m.webhook_cards))].filter(Boolean).join("\n\n") : m.text,
        threadId: m.thread_id,
        alsoChannel: !!m.also_channel,
        createdAt: new Date(Number(m.created_at)).toISOString(),
        ...(m.edited_at ? { editedAt: new Date(Number(m.edited_at)).toISOString() } : {}),
        // Files uploaded into the channel (lib/chat-files.ts): in the
        // archive under chat-files/<id>.
        ...(files.some((f) => f.message_id === m.id)
          ? { files: files.filter((f) => f.message_id === m.id).map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: Number(f.size || 0) })) }
          : {}),
      })),
    });
  }
  return channels.length ? { format: "flowplan-chat-1", channels } : undefined;
}

// ---- Account merge (lib/account-merge.ts) ----

// After the rows moved: direct conversations of the merged account get the
// key of their members again (a conversation of the two accounts becomes
// one with oneself); one that would repeat an existing key keeps its
// messages but is found by its id only.
export async function rekeyDirectConversations(userId: string) {
  for (const channel of await all<{ id: string; workspace_id: string; dm_key: string }>(
    "SELECT c.id,c.workspace_id,c.dm_key FROM chat_channels c JOIN chat_members m ON m.channel_id=c.id WHERE m.user_id=? AND c.kind='direct'",
    userId,
  )) {
    const key = (await all<{ user_id: string }>("SELECT user_id FROM chat_members WHERE channel_id=? ORDER BY user_id", channel.id)).map((m) => m.user_id).join(",");
    if (key === channel.dm_key) continue;
    const taken = await one("SELECT 1 FROM chat_channels WHERE workspace_id=? AND dm_key=? AND id<>?", channel.workspace_id, key, channel.id);
    await run("UPDATE chat_channels SET dm_key=? WHERE id=?", taken ? null : key, channel.id);
  }
}

// ---- Commands (lib/api.ts) ----

export const CHAT_ACTIONS = [
  "chat.channel.create",
  "chat.channel.update",
  "chat.channel.delete",
  "chat.channel.members",
  "chat.channel.leave",
  // lib/chat-settings.ts (schema 185).
  "chat.channel.join",
  "chat.channel.admins",
  "chat.dm.open",
  "chat.send",
  "chat.edit",
  "chat.delete",
  "chat.react",
  "chat.read",
  "chat.notify",
  "chat.toTask",
  "chat.toPage",
  "chat.retention",
  // lib/chat-extras.ts (schema 171).
  "chat.pin",
  "chat.schedule",
  "chat.schedule.cancel",
  "chat.remind",
  "chat.receipts",
  // lib/chat-presence.ts (schema 172).
  "chat.status",
  "chat.dnd",
  "chat.quiet",
  // lib/chat-typing.ts (schema 183).
  "chat.typing",
  "chat.showTyping",
  // lib/chat-webhooks.ts (schema 207).
  "chat.webhook.create",
  "chat.webhook.regenerate",
  "chat.webhook.revoke",
] as const;
export type ChatAction = (typeof CHAT_ACTIONS)[number];
export const isChatAction = (action: string): action is ChatAction => (CHAT_ACTIONS as readonly string[]).includes(action);
// Private: no trace in the activity log (each message would be one); what
// changes a channel or deletes someone else's message is logged.
export const UNAUDITED_CHAT_ACTIONS = new Set<string>(["chat.send", "chat.edit", "chat.react", "chat.read", "chat.notify", "chat.dm.open", "chat.schedule", "chat.schedule.cancel", "chat.remind", "chat.receipts", "chat.status", "chat.dnd", "chat.quiet", "chat.typing", "chat.showTyping", "chat.channel.join"]);

export async function chatCommand(user: Identity, action: ChatAction, b: Record<string, unknown>): Promise<unknown> {
  switch (action) {
    case "chat.channel.create":
      return await createChannel(user, b);
    case "chat.channel.update":
      return await updateChannel(user, b);
    case "chat.channel.delete":
      return await deleteChannel(user, b);
    case "chat.channel.members":
      return await channelMembers(user, b);
    case "chat.channel.leave":
      return await leaveChannel(user, b);
    case "chat.channel.join":
      return await joinChannel(user, b);
    case "chat.channel.admins":
      return await (await import("./chat-settings")).setChannelAdmins(user, b);
    case "chat.dm.open":
      return await openDirect(user, b);
    case "chat.send":
      return await sendMessage(user, b);
    case "chat.edit":
      return await editMessage(user, b);
    case "chat.delete":
      return await deleteMessage(user, b);
    case "chat.react":
      return await reactToMessage(user, b);
    case "chat.read":
      return await readChannel(user, b);
    case "chat.notify":
      return await setNotifyLevel(user, b);
    case "chat.toTask":
      return await messageToTask(user, b);
    case "chat.toPage":
      return await messageToPage(user, b);
    case "chat.retention":
      return await setChatRetention(user, b);
    case "chat.pin":
      return await (await import("./chat-extras")).pinMessage(user, b);
    case "chat.schedule":
      return await (await import("./chat-extras")).scheduleMessage(user, b);
    case "chat.schedule.cancel":
      return await (await import("./chat-extras")).cancelScheduled(user, b);
    case "chat.remind":
      return await (await import("./chat-extras")).remindOfMessage(user, b);
    case "chat.receipts":
      return await (await import("./chat-extras")).setReceipts(user, b);
    case "chat.status":
      return await (await import("./chat-presence")).setStatus(user, b);
    case "chat.dnd":
      return await (await import("./chat-presence")).setDoNotDisturb(user, b);
    case "chat.quiet":
      return await (await import("./chat-presence")).setQuietHours(user, b);
    case "chat.typing":
      return await (await import("./chat-typing")).setTyping(user, b);
    case "chat.showTyping":
      return await (await import("./chat-typing")).setTypingShown(user, b);
    case "chat.webhook.create":
      return await (await import("./chat-webhooks")).createWebhook(user, b);
    case "chat.webhook.regenerate":
      return await (await import("./chat-webhooks")).regenerateWebhook(user, b);
    case "chat.webhook.revoke":
      return await (await import("./chat-webhooks")).revokeWebhook(user, b);
  }
}
