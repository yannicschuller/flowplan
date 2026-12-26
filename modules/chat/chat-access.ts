// Who may do what in the chat (#951, modules/chat/chat.ts), and the rows
// every part of the chat reads (its limits: modules/chat/chat-client.ts
// CHAT_LIMITS). No permission model of its own –
// the space's rights:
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
//     the space (modules/workspaces/space-manage.ts canManageSpace – the workspace's
//     owners, the space's owner).
//   - A private channel: the same, and only for its members (chat_members);
//     losing access to the space ends access to the channel.
//   - A direct conversation: its members only (two to CHAT_LIMITS.direct full
//     members of one workspace), fixed when it is opened.
//   - Every space has its channel "Allgemein"/"General" (general=1), made
//     once chat is on for the workspace and the space is listed; it can be
//     neither renamed, archived, made private nor deleted.
//   - Own messages stay editable and deletable for good; an edit sets
//     edited_at ("bearbeitet").
import { z } from "zod";
import { and, asc, eq, sql as q } from "drizzle-orm";
import { all, one, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { chatMembersTable } from "@/modules/platform/db-schema/chat-members";
import { chatMessagesTable } from "@/modules/platform/db-schema/chat-messages";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, memberRole, spaceRole } from "@/modules/workspaces/permissions";
import { canManageSpace } from "@/modules/workspaces/space-manage";
import { encryptedSpace } from "@/modules/auth/e2ee-server";
import { pageShielded } from "@/modules/page-locks/page-locks";
import { moduleOffWhere, requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { channelRules, mayAlsoChannel, mayMentionChannel, mayPostTop, mayReply, mayStartCall, type Standing } from "./chat-rules";
import { CHAT_LIMITS, chatHash, parseChatHash } from "./chat-client";
import type { Identity, Page, Role, Space } from "@/modules/shared/types";

// The least role in the space that posts (comment rights, see above).
const POST_MIN: Role = "viewer";
export const MANAGE_MIN: Role = "editor";
export const rank = { viewer: 1, editor: 2, owner: 3 } satisfies Record<Role, number>;

// ---- Texts (English in modules/i18n/i18n-errors.ts) ----

export const CHAT_TEXTS = {
  membersOnly: "Der Chat ist nur für Mitglieder des Arbeitsbereichs.",
  notFound: "Unterhaltung nicht gefunden.",
  spaceNotFound: "Bereich nicht gefunden.",
  idTaken: "Diese Kennung ist bereits vergeben.",
  readOnly: "Dieses API-Token darf nur lesen.",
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
  // A channel's settings and rules (schema 185, modules/chat/chat-rules.ts).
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
// "Langsamer Modus" (English in modules/i18n/i18n-errors.ts patterns).
export const slowModeText = (seconds: number) => `Langsamer Modus: Du kannst in ${seconds} Sekunden wieder schreiben.`;
export const fail = (status: number, text: string): never => {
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
  // Schema 185: the channel's settings (modules/chat/chat-rules.ts).
  icon?: string | null;
  description?: string | null;
  linked_page_id?: string | null;
  post_rule?: string | null;
  mention_rule?: string | null;
  call_rule?: string | null;
  threads_only?: number | null;
  slow_mode?: number | null;
  retention_days?: number | null;
  // Schema 187: a voice room (modules/chat/chat-rules.ts mayEnterVoiceRoom).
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
  // Schema 183: brought in by the Slack import (modules/chat/chat-slack-import.ts) –
  // where from, and the writer's name when they have no account here.
  import_key?: string | null;
  import_author?: string | null;
  // Schema 207: posted by an incoming webhook (modules/chat/chat-webhooks.ts) – its
  // id, the name and emoji it showed, Slack's attachments as cards.
  webhook_id?: string | null;
  webhook_name?: string | null;
  webhook_icon?: string | null;
  webhook_cards?: string | null;
};
export type { NotifyLevel } from "./channel-summary";

export const uuid = z.uuid();
// Only emoji (a reaction, a channel's icon, a status, an imported reaction).
export const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|\p{Emoji_Modifier}|‍|️)+$/u;
export const userIds = (max: number) => z.array(uuid).max(max);
export const asUser = (userId: string) => ({ id: userId });
// raw (every SELECT * of this file): whole rows read as ChatChannel, ChatMessageRow, Page or
// Space reach API responses, exports and other modules; columns the generated schema lacks stay
export const channelRow = async (channelId: string) => await one<ChatChannel>("SELECT * FROM chat_channels WHERE id=?", channelId);
export const spaceRow = async (spaceId: string) => await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);

// ---- Who may do what ----

// A full member of the workspace (not a guest): the only people with chat.
export async function chatRole(user: Pick<Identity, "id">, workspaceId: string): Promise<Role | null> {
  const role = await memberRole(asUser(user.id), workspaceId);
  if (!role || (await isGuest(user, workspaceId))) return null;
  return role;
}
export async function requireChatPerson(user: Identity, workspaceId: string) {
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
// admins); channelAdmin – the channel's rules (modules/chat/chat-rules.ts); admin –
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
export const isMember = async (channelId: string, userId: string) =>
  (await orm.select({ x: q`1` }).from(chatMembersTable).where(and(eq(chatMembersTable.channel_id, channelId), eq(chatMembersTable.user_id, userId))).limit(1)).length > 0;

type ChatReader = Pick<Identity, "id" | "apiScope">;
// What the rule below asks about a person in a workspace: whether they are
// one of its people with chat, their standing in the spaces of the
// conversations (only those they may read), and which conversations they
// belong to (chat_members) or are promoted in (chat_admins). Read for one
// conversation or for a whole list with the same few statements; good for
// the one answer it was read for.
type SpaceStanding = { role: Role; manages: boolean; encrypted: boolean };
type AccessFacts = { workspaceId: string; person: boolean; spaces: ReadonlyMap<string, SpaceStanding>; member: ReadonlySet<string>; promoted: ReadonlySet<string> };

function accessFrom(user: ChatReader, channel: ChatChannel, facts: AccessFacts): ChatAccess {
  if (!facts.person || channel.workspace_id !== facts.workspaceId) return NONE;
  const writes = user.apiScope !== "read";
  if (channel.kind === "direct") {
    if (!facts.member.has(channel.id)) return NONE;
    const post = writes && !channel.archived_at;
    return { ...NONE, read: true, post, top: post, reply: post, also: post, channelMention: post, call: post };
  }
  const space = channel.space_id ? facts.spaces.get(channel.space_id) : undefined;
  if (!space) return NONE;
  if (channel.private && !facts.member.has(channel.id)) return NONE;
  const { role, encrypted } = space;
  const admin = writes && space.manages;
  const editor = writes && rank[role] >= rank[MANAGE_MIN];
  const channelAdmin = writes && (admin || (!!channel.created_by && channel.created_by === user.id) || facts.promoted.has(channel.id));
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
async function accessFacts(user: ChatReader, workspaceId: string, channels: ChatChannel[]): Promise<AccessFacts> {
  const spaces = new Map<string, SpaceStanding>();
  const member = new Set<string>();
  const promoted = new Set<string>();
  const facts = { workspaceId, person: !!(await chatRole(user, workspaceId)), spaces, member, promoted };
  if (!facts.person || !channels.length) return facts;
  const spaceIds = [...new Set(channels.flatMap((c) => c.space_id ?? []))];
  // raw: whole Space rows, and any number of ids as one JSON list parameter
  for (const space of spaceIds.length ? await all<Space>(`SELECT * FROM spaces WHERE id IN ${sql.jsonValues()}`, JSON.stringify(spaceIds)) : []) {
    const role = space.deleted_at || space.workspace_id !== workspaceId ? null : await spaceRole(user, space);
    if (role) spaces.set(space.id, { role, manages: await canManageSpace(user, space), encrypted: !!(await encryptedSpace(space.id)) });
  }
  // raw: the ids as one JSON list parameter
  const ids = JSON.stringify(channels.map((c) => c.id));
  const rows = await all<{ channel_id: string; admin: number }>(
    `SELECT channel_id,0 admin FROM chat_members WHERE user_id=? AND channel_id IN ${sql.jsonValues()} UNION ALL SELECT channel_id,1 admin FROM chat_admins WHERE user_id=? AND channel_id IN ${sql.jsonValues()}`,
    user.id,
    ids,
    user.id,
    ids,
  );
  for (const row of rows) (row.admin ? promoted : member).add(row.channel_id);
  return facts;
}
export async function chatAccess(user: ChatReader, channel: ChatChannel): Promise<ChatAccess> {
  return accessFrom(user, channel, await accessFacts(user, channel.workspace_id, [channel]));
}
// The conversations of `channels` (of one workspace) the person may read, with what they may do there.
export async function readableAccess(user: ChatReader, workspaceId: string, channels: ChatChannel[]): Promise<{ channel: ChatChannel; access: ChatAccess }[]> {
  const facts = await accessFacts(user, workspaceId, channels);
  return channels.map((channel) => ({ channel, access: accessFrom(user, channel, facts) })).filter(({ access }) => access.read);
}
export async function mayReadChannel(user: ChatReader, channel: ChatChannel) {
  return (await chatAccess(user, channel)).read;
}
// A conversation the person may read (404 otherwise: nobody learns that a
// private channel exists).
export async function requireChannel(user: Identity, channelId: Parameters<typeof uuid.parse>[0]) {
  const channel = await channelRow(uuid.parse(channelId));
  if (!channel) fail(404, CHAT_TEXTS.notFound);
  const access = await chatAccess(user, channel!);
  if (!access.read) fail(404, CHAT_TEXTS.notFound);
  return { channel: channel!, access };
}
export async function requireMessage(user: Identity, messageId: Parameters<typeof uuid.parse>[0]) {
  const message = await one<ChatMessageRow>("SELECT * FROM chat_messages WHERE id=?", uuid.parse(messageId));
  if (!message) fail(404, CHAT_TEXTS.messageNotFound);
  const { channel, access } = await requireChannel(user, message!.channel_id);
  return { message: message!, channel, access };
}
export async function requirePost(user: Identity, channel: ChatChannel, access: ChatAccess) {
  await requireModuleIn("chat", channel.workspace_id);
  if (channel.archived_at) fail(409, CHAT_TEXTS.archived);
  if (!access.post) fail(403, CHAT_TEXTS.noPost);
}

// The ids of `channelIds` in `workspaceId` the person may read (the live
// signal, modules/workspaces/workspace-live.ts).
export async function readableChats(user: Identity, workspaceId: string, channelIds: string[]): Promise<string[]> {
  if (!channelIds.length || !(await chatRole(user, workspaceId))) return [];
  // raw: whole rows, and any number of ids as one JSON list parameter
  const rows = await all<ChatChannel>(`SELECT * FROM chat_channels WHERE workspace_id=? AND id IN ${sql.jsonValues()}`, workspaceId, JSON.stringify(channelIds));
  const out: string[] = [];
  for (const channel of rows) if (await mayReadChannel(user, channel)) out.push(channel.id);
  return out;
}

// Everyone who may read a conversation (notifications of @channel and of
// "Alle Nachrichten"): the members of a private channel or a direct
// conversation, the readers of the space for a public channel.
export async function readers(channel: ChatChannel, limit: number = CHAT_LIMITS.channelMention): Promise<string[]> {
  const candidates =
    channel.kind === "direct" || channel.private
      ? await orm
          .select({ user_id: chatMembersTable.user_id })
          .from(chatMembersTable)
          .where(eq(chatMembersTable.channel_id, channel.id))
          .orderBy(asc(chatMembersTable.joined_at), asc(chatMembersTable.user_id))
      : await orm
          .select({ user_id: membersTable.user_id })
          .from(membersTable)
          .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
          .where(and(eq(membersTable.workspace_id, channel.workspace_id), eq(usersTable.disabled, 0)))
          .orderBy(asc(usersTable.created_at), asc(membersTable.user_id));
  const out: string[] = [];
  for (const { user_id } of candidates) {
    if (out.length >= limit) break;
    if (await mayReadChannel(asUser(user_id), channel)) out.push(user_id);
  }
  return out;
}

// A message's link, also of its notifications (the address the tab opens,
// modules/chat/chat-client.ts chatHash).
export const messageLink = (channelId: string, messageId: string) => `#${chatHash(channelId, messageId)}`;
// Whether a notification's chat link (messageLink) still leads to a message
// the person may read (push, modules/notifications/push.ts).
// A link to the conversation alone (a call's ring, modules/chat/chat-calls.ts):
// whether the person may read it.
export async function chatLinkReadable(userId: string, link: string) {
  const { channelId, messageId } = (link.startsWith("#") && parseChatHash(link)) || {};
  if (!channelId) return false;
  if (messageId) {
    const [message] = await orm
      .select({ deleted_at: chatMessagesTable.deleted_at })
      .from(chatMessagesTable)
      .where(and(eq(chatMessagesTable.id, messageId), eq(chatMessagesTable.channel_id, channelId)))
      .limit(1);
    if (!message || message.deleted_at) return false;
  }
  const channel = await channelRow(channelId);
  return !!channel && (await mayReadChannel(asUser(userId), channel));
}

// ---- Files ----

// Whether the person may read a file because a message they may read shows
// it (modules/files/file-access.ts through modules/files/file-links.ts readableThroughLink).
export async function readableThroughChat(user: Identity, fileId: string, ownerPageId: string) {
  // raw: whole chat_channels rows (ChatChannel)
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
