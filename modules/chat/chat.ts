// Chat (#951, epic #956): channels per space, direct messages and threads.
// The server foundation – the UI (a "Chat" section in the sidebar, opening
// in the main area or the split pane) builds on these commands and reads.
// Tables: modules/platform/db.ts migrateChat (schema 169) and migrateChatExtras (171,
// modules/chat/chat-extras.ts: pins, messages sent later, reminders, read receipts,
// encrypted channel names, files uploaded into a conversation).
// Here: the channels, the conversations as a reader sees them, search,
// retention, the archive export and the commands. Who may do what:
// modules/chat/chat-access.ts; the messages, read state and notifications:
// modules/chat/chat-messages.ts.
//
// Live: every change signals the conversation on the workspace's live
// channel (modules/workspaces/workspace-live.ts "chat"), only to people who may read it;
// the tab then asks for the new messages.
import type { ChannelSummary, NotifyLevel } from "@/modules/chat/channel-summary";
export type { ChannelSummary } from "@/modules/chat/channel-summary";
import { z } from "zod";
import { and, eq, isNull, ne, sql as q } from "drizzle-orm";
import { all, audit, id, one, run, sql } from "@/modules/platform/db";
import { registeredCommandRunner, type CommandRunner } from "@/modules/platform/command-runner";
import { orm } from "@/modules/platform/orm";
import { captureTargetsTable } from "@/modules/platform/db-schema/capture-targets";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { chatMembersTable } from "@/modules/platform/db-schema/chat-members";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { chatAdminsTable } from "./db-schema/chat-admins";
import { chatLinksTable } from "./db-schema/chat-links";
import { chatReadsTable } from "./db-schema/chat-reads";
import { pageRole, spaceRole } from "@/modules/workspaces/permissions";
import { encryptedSpace } from "@/modules/auth/e2ee-server";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { chatsChanged } from "@/modules/workspaces/workspace-live";
import { channelRules, effectiveRetention, retentionAllowed, CALL_RULES, MENTION_RULES, POST_RULES, SLOW_MODE_MAX, SLOW_MODE_MIN } from "./chat-rules";
import { asUser, CHAT_TEXTS, chatAccess, chatEnabled, chatRole, channelRow, fail, isMember, MANAGE_MIN, messageLink, rank, readableAccess, readers, requireChannel, requireChatPerson, requireMessage, spaceRow, userIds, uuid, type ChatAccess, type ChatChannel, type ChatMessageRow } from "./chat-access";
import { CHAT_LIMITS } from "./chat-client";
import {
  cipherText,
  defaultLevel,
  editMessage,
  deleteMessage,
  forgetNotifications,
  leftPublic,
  messageViews,
  plainExcerpt,
  reactionEmoji,
  reactToMessage,
  readChannel,
  readableText,
  readStates,
  refsOf,
  sendMessage,
  setNotifyLevel,
  snoozedUntil,
  unreadCounts,
  unreadOf,
  userName,
  type ReadState,
} from "./chat-messages";
import { purgeChatFilesOfChannels, sweepChatFiles } from "./chat-files";
import { cancelScheduled, pinMessage, pinnedIds, readReceipts, remindOfMessage, scheduleMessage, setReceipts } from "./chat-extras";
import { voiceRoomPeople } from "./chat-calls";
import { setDoNotDisturb, setQuietHours, setStatus } from "./chat-presence";
import { setTyping, setTypingShown, typingShown } from "./chat-typing";
import { setChannelAdmins } from "./chat-settings";
import { createWebhook, regenerateWebhook, revokeWebhook } from "./chat-webhooks";
import { cardsPlainText, storedCards } from "./chat-webhook-format";
import { notificationExcerpt } from "@/modules/platform/notification-fields";
import type { Identity, Page, Space } from "@/modules/shared/types";

// How many days the workspace keeps messages (null: for good).
const workspaceRetention = async (workspaceId: string) =>
  (await orm.select({ days: workspacesTable.chat_retention_days }).from(workspacesTable).where(eq(workspacesTable.id, workspaceId)).limit(1))[0]?.days ?? null;

// ---- Channels ----

// The space's channel "Allgemein": made once (the unique index keeps it one).
async function ensureGeneral(space: Space) {
  await orm
    .insert(chatChannelsTable)
    .values({ id: id(), workspace_id: space.workspace_id, space_id: space.id, kind: "channel", name: null, private: 0, general: 1, created_at: Date.now() })
    .onConflictDoNothing();
}

const channelName = z
  .string()
  .trim()
  .min(1)
  .max(CHAT_LIMITS.name)
  .refine((v) => !/[^ -\uffff]|[<>]/.test(v), "Ungültige Eingabe.");
const topic = z.string().trim().max(CHAT_LIMITS.topic);

async function nameFree(spaceId: string, name: string, except?: string) {
  const c = chatChannelsTable;
  const [taken] = await orm
    .select({ x: q`1` })
    .from(c)
    .where(and(eq(c.space_id, spaceId), q`lower(${c.name}) = lower(${name})`, isNull(c.archived_at), except ? ne(c.id, except) : undefined))
    .limit(1);
  if (taken) fail(409, CHAT_TEXTS.nameTaken);
}
// People who may join a private channel: full members who may read the space.
async function addMembers(user: Identity, channel: ChatChannel, people: string[]) {
  const space = (await spaceRow(channel.space_id!))!;
  for (const person of new Set(people)) {
    if (!(await chatRole(asUser(person), channel.workspace_id)) || !(await spaceRole(asUser(person), space))) fail(400, CHAT_TEXTS.memberAccess);
    await addMember(channel.id, person, user.id);
  }
}
const addMember = async (channelId: string, userId: string, by: string) =>
  await orm.insert(chatMembersTable).values({ channel_id: channelId, user_id: userId, added_by: by, joined_at: Date.now() }).onConflictDoNothing();

const createChannelInput = z.object({
  // A client-chosen id: an encrypted name is bound to it.
  id: uuid.optional(),
  spaceId: uuid,
  name: channelName.optional(),
  nameCipher: cipherText.optional(),
  topic: topic.optional(),
  private: z.boolean().optional(),
  members: userIds(CHAT_LIMITS.members).optional(),
  // A voice room (schema 187, modules/chat/chat-rules.ts).
  voice: z.boolean().optional(),
});
export async function createChannel(user: Identity, input: Parameters<typeof createChannelInput.parse>[0]) {
  const b = createChannelInput.parse(input);
  const space = await spaceRow(b.spaceId);
  if (!space || space.deleted_at) fail(404, CHAT_TEXTS.spaceNotFound);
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
  if (b.id && (await channelRow(b.id))) fail(409, CHAT_TEXTS.idTaken);
  const channelId = b.id ?? id();
  await orm.insert(chatChannelsTable).values({
    id: channelId,
    workspace_id: space!.workspace_id,
    space_id: space!.id,
    kind: "channel",
    name: b.name ?? null,
    name_cipher: b.nameCipher ?? null,
    topic: b.topic || null,
    private: b.private ? 1 : 0,
    created_by: user.id,
    created_at: Date.now(),
    voice: b.voice ? 1 : 0,
  });
  const channel = (await channelRow(channelId))!;
  if (b.private) await addMembers(user, channel, [user.id, ...(b.members || [])]);
  chatsChanged([channelId]);
  return { id: channelId };
}

const description = z.string().trim().max(CHAT_LIMITS.description);
const updateInput = z.object({
  channelId: uuid,
  name: channelName.optional(),
  nameCipher: z.string().optional(),
  topic: topic.nullable().optional(),
  archived: z.boolean().optional(),
  // Schema 185 (modules/chat/chat-rules.ts). Who manages the channel (editors of
  // the space, channel admins):
  icon: z.string().nullable().optional(),
  description: description.nullable().optional(),
  linkedPageId: uuid.nullable().optional(),
  // … and only channel admins:
  private: z.boolean().optional(),
  postRule: z.enum(POST_RULES).optional(),
  mentionRule: z.enum(MENTION_RULES).optional(),
  callRule: z.enum(CALL_RULES).optional(),
  threadsOnly: z.boolean().optional(),
  slowMode: z.number().int().min(SLOW_MODE_MIN).max(SLOW_MODE_MAX).nullable().optional(),
  retentionDays: z.number().int().min(1).max(CHAT_LIMITS.retentionMax).nullable().optional(),
  voice: z.boolean().optional(),
});
export async function updateChannel(user: Identity, input: Parameters<typeof updateInput.parse>[0]) {
  const b = updateInput.parse(input);
  if (b.nameCipher !== undefined) cipherText.parse(b.nameCipher);
  // A channel's icon: one emoji (the reactions' rule).
  if (b.icon) reactionEmoji.parse(b.icon);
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
    const workspaceDays = await workspaceRetention(channel.workspace_id);
    if (!retentionAllowed(b.retentionDays, workspaceDays === null ? null : Number(workspaceDays))) fail(400, CHAT_TEXTS.retentionLonger);
  }
  if (b.linkedPageId) {
    // A page of this workspace the person may read (it is shown to each
    // reader only when they may read it too).
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", b.linkedPageId);
    if (!page || page.deleted_at || page.workspace_id !== channel.workspace_id || !(await pageRole(user, page))) fail(400, CHAT_TEXTS.linkedPage);
  }
  const set = (values: Partial<typeof chatChannelsTable.$inferInsert>) => orm.update(chatChannelsTable).set(values).where(eq(chatChannelsTable.id, channel.id));
  if (b.nameCipher !== undefined) await set({ name_cipher: b.nameCipher });
  if (b.name !== undefined) {
    await nameFree(channel.space_id!, b.name, channel.id);
    await set({ name: b.name });
  }
  if (b.topic !== undefined) await set({ topic: b.topic || null });
  if (b.archived !== undefined) await set({ archived_at: b.archived ? Date.now() : null });
  if (b.icon !== undefined) await set({ icon: b.icon || null });
  if (b.description !== undefined) await set({ description: b.description || null });
  if (b.linkedPageId !== undefined) await set({ linked_page_id: b.linkedPageId });
  if (b.postRule !== undefined) await set({ post_rule: b.postRule === "all" ? null : b.postRule });
  if (b.mentionRule !== undefined) await set({ mention_rule: b.mentionRule === "all" ? null : b.mentionRule });
  if (b.callRule !== undefined) await set({ call_rule: b.callRule === "all" ? null : b.callRule });
  if (b.threadsOnly !== undefined) await set({ threads_only: b.threadsOnly ? 1 : 0 });
  if (b.slowMode !== undefined) await set({ slow_mode: b.slowMode });
  if (b.retentionDays !== undefined) await set({ retention_days: b.retentionDays });
  if (b.voice !== undefined) await set({ voice: b.voice ? 1 : 0 });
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
    const opened = new Set(
      (await orm.select({ user_id: chatReadsTable.user_id }).from(chatReadsTable).where(and(eq(chatReadsTable.channel_id, channel.id), isNull(chatReadsTable.left_at)))).map((r) => r.user_id),
    );
    const keep = (await readers(channel, CHAT_LIMITS.channelMention)).filter((p) => opened.has(p) || p === channel.created_by);
    const people = [...new Set([user.id, ...keep])].slice(0, CHAT_LIMITS.members);
    for (const person of people) await addMember(channel.id, person, user.id);
  }
  await orm.update(chatChannelsTable).set({ private: on ? 1 : 0 }).where(eq(chatChannelsTable.id, channel.id));
  await audit(user.id, on ? "chat.channel.private" : "chat.channel.public", channel.id, channel.name ?? "");
}

// Deleting a channel with its messages: who manages the space.
const channelInput = z.object({ channelId: uuid });
export async function deleteChannel(user: Identity, input: Parameters<typeof channelInput.parse>[0]) {
  const b = channelInput.parse(input);
  const { channel, access } = await requireChannel(user, b.channelId);
  if (channel.kind !== "channel" || !access.admin) fail(403, CHAT_TEXTS.noDelete);
  if (channel.general) fail(409, CHAT_TEXTS.general);
  await forgetNotifications(channel.id);
  await purgeChatFilesOfChannels([channel.id]);
  await orm.delete(chatChannelsTable).where(eq(chatChannelsTable.id, channel.id));
  chatsChanged([channel.id]);
  return { ok: true };
}

// Members of a private channel: anyone in it adds people who may read the
// space; who may edit the space also removes them. Everyone may leave.
const channelMembersInput = z.object({ channelId: uuid, add: userIds(CHAT_LIMITS.members).optional(), remove: userIds(CHAT_LIMITS.members).optional() });
export async function channelMembers(user: Identity, input: Parameters<typeof channelMembersInput.parse>[0]) {
  const b = channelMembersInput.parse(input);
  const { channel, access } = await requireChannel(user, b.channelId);
  if (channel.kind !== "channel" || !channel.private) fail(400, CHAT_TEXTS.notPrivate);
  await requireModuleIn("chat", channel.workspace_id);
  if (!access.post) fail(403, CHAT_TEXTS.noPost);
  if (b.add?.length) await addMembers(user, channel, b.add);
  const others = (b.remove || []).filter((p) => p !== user.id);
  if (others.length && !access.manage) fail(403, CHAT_TEXTS.noManage);
  for (const person of b.remove || []) await orm.delete(chatMembersTable).where(and(eq(chatMembersTable.channel_id, channel.id), eq(chatMembersTable.user_id, person)));
  chatsChanged([channel.id]);
  return { members: await memberList(channel.id) };
}
// Leaving: a private channel or a direct conversation – the membership
// goes; a public channel – it leaves the person's list (chat_reads.left_at)
// and tells them only of personal mentions until they join again.
// "Allgemein" is left by nobody.
export async function leaveChannel(user: Identity, input: Parameters<typeof channelInput.parse>[0]) {
  const b = channelInput.parse(input);
  const { channel } = await requireChannel(user, b.channelId);
  if (channel.kind === "direct" || channel.private) {
    await orm.delete(chatMembersTable).where(and(eq(chatMembersTable.channel_id, channel.id), eq(chatMembersTable.user_id, user.id)));
    await orm.delete(chatReadsTable).where(and(eq(chatReadsTable.channel_id, channel.id), eq(chatReadsTable.user_id, user.id)));
    await orm.delete(chatAdminsTable).where(and(eq(chatAdminsTable.channel_id, channel.id), eq(chatAdminsTable.user_id, user.id)));
  } else {
    if (channel.general) fail(409, CHAT_TEXTS.generalPublic);
    const now = Date.now();
    await orm
      .insert(chatReadsTable)
      .values({ channel_id: channel.id, user_id: user.id, read_seq: channel.last_seq, left_at: now, updated_at: now })
      .onConflictDoUpdate({ target: [chatReadsTable.channel_id, chatReadsTable.user_id], set: { left_at: q`excluded.left_at`, updated_at: q`excluded.updated_at` } });
  }
  chatsChanged([channel.id]);
  return { ok: true };
}
// Joining a public channel again (one may read it all along).
export async function joinChannel(user: Identity, input: Parameters<typeof channelInput.parse>[0]) {
  const b = channelInput.parse(input);
  const { channel } = await requireChannel(user, b.channelId);
  // A private channel or a direct conversation: one reads it as a member.
  if (channel.kind !== "channel" || channel.private) return { ok: true };
  await orm
    .update(chatReadsTable)
    .set({ left_at: null, updated_at: Date.now() })
    .where(and(eq(chatReadsTable.channel_id, channel.id), eq(chatReadsTable.user_id, user.id)));
  chatsChanged([channel.id]);
  return { ok: true };
}
// Who belongs to each of these conversations (an entry for every one), by name.
async function memberLists(channelIds: string[]): Promise<Map<string, { id: string; name: string }[]>> {
  const lists = new Map<string, { id: string; name: string }[]>(channelIds.map((channelId) => [channelId, []]));
  // raw: any number of ids as one JSON list parameter
  const rows = channelIds.length
    ? await all<{ channel_id: string; id: string; name: string }>(
        `SELECT m.channel_id,u.id,u.name FROM chat_members m JOIN users u ON u.id=m.user_id WHERE m.channel_id IN ${sql.jsonValues()} ORDER BY lower(u.name),u.id`,
        JSON.stringify(channelIds),
      )
    : [];
  for (const { channel_id, ...person } of rows) lists.get(channel_id)!.push(person);
  return lists;
}
const memberList = async (channelId: string) => (await memberLists([channelId])).get(channelId)!;

// A direct conversation with these people (the writer included): the
// existing one, else a new one.
const openDirectInput = z.object({ workspaceId: uuid, userIds: userIds(CHAT_LIMITS.direct - 1) });
export async function openDirect(user: Identity, input: Parameters<typeof openDirectInput.parse>[0]) {
  const b = openDirectInput.parse(input);
  await requireChatPerson(user, b.workspaceId);
  await requireModuleIn("chat", b.workspaceId);
  if (user.apiScope === "read") fail(403, CHAT_TEXTS.readOnly);
  const people = [...new Set([user.id, ...b.userIds])].sort();
  for (const person of people) {
    const [active] = await orm.select({ x: q`1` }).from(usersTable).where(and(eq(usersTable.id, person), eq(usersTable.disabled, 0))).limit(1);
    if (!active || !(await chatRole(asUser(person), b.workspaceId))) fail(400, CHAT_TEXTS.directPeople);
  }
  const key = people.join(",");
  const [existing] = await orm
    .select({ id: chatChannelsTable.id })
    .from(chatChannelsTable)
    .where(and(eq(chatChannelsTable.workspace_id, b.workspaceId), eq(chatChannelsTable.dm_key, key)))
    .limit(1);
  if (existing) {
    // Someone who left comes back by opening it again.
    if (!(await isMember(existing.id, user.id))) await addMember(existing.id, user.id, user.id);
    return { id: existing.id, created: false };
  }
  const channelId = id();
  await orm.insert(chatChannelsTable).values({ id: channelId, workspace_id: b.workspaceId, kind: "direct", dm_key: key, created_by: user.id, created_at: Date.now() });
  for (const person of people) await orm.insert(chatMembersTable).values({ channel_id: channelId, user_id: person, added_by: user.id, joined_at: Date.now() });
  chatsChanged([channelId]);
  return { id: channelId, created: true };
}

// The channels' linked pages as this reader may see them, by page id (modules/chat/chat-settings.ts).
type LinkedPage = NonNullable<ChannelSummary["linkedPage"]>;
async function linkedPages(user: Identity, workspaceId: string, channels: ChatChannel[]): Promise<Map<string, LinkedPage>> {
  const shown = new Map<string, LinkedPage>();
  const ids = [...new Set(channels.flatMap((c) => c.linked_page_id ?? []))];
  if (!ids.length) return shown;
  let locked: Set<string> | undefined;
  // raw: whole Page rows, and any number of ids as one JSON list parameter
  for (const page of await all<Page>(`SELECT * FROM pages WHERE id IN ${sql.jsonValues()}`, JSON.stringify(ids))) {
    if (page.deleted_at || page.workspace_id !== workspaceId || !(await pageRole(user, page))) continue;
    // Behind a journal PIN or a protection password: not shown either.
    locked ??= await lockedPageIds(user, workspaceId);
    if (locked.has(page.id)) continue;
    // An encrypted title stays in the browser (the client knows it).
    const encrypted = !!(await encryptedSpace(page.space_id));
    shown.set(page.id, { id: page.id, title: encrypted ? null : page.title, icon: encrypted ? "" : page.icon || "", kind: page.kind });
  }
  return shown;
}
// What a conversation's summary shows besides its own row and the person's rights there.
type SummaryFacts = {
  read: ReadState | undefined;
  unread: { messages: number; mentions: number };
  members: { id: string; name: string }[] | undefined;
  receipts: { userId: string; seq: number }[] | undefined;
  linkedPage: LinkedPage | null;
  voicePeople: { id: string; name: string }[] | undefined;
};
const showsMembers = (channel: ChatChannel) => channel.kind === "direct" || !!channel.private;
const isVoiceRoom = (channel: ChatChannel) => channel.kind === "channel" && !!channel.voice;
function summaryFrom(channel: ChatChannel, access: ChatAccess, { read, unread, members, receipts, linkedPage, voicePeople }: SummaryFacts): ChannelSummary {
  const own = read?.notify ?? null;
  return {
    id: channel.id,
    kind: channel.kind,
    spaceId: channel.space_id,
    name: channel.name,
    general: !!channel.general,
    topic: channel.topic,
    private: !!channel.private,
    archived: !!channel.archived_at,
    encrypted: access.encrypted,
    ...(showsMembers(channel) && { members }),
    lastSeq: Number(channel.last_seq),
    lastMessageAt: channel.last_message_at === null ? null : Number(channel.last_message_at),
    unread: unread.messages,
    mentions: unread.mentions,
    notify: own ?? defaultLevel(channel),
    notifyOwn: own !== null,
    mayPost: access.post && !channel.archived_at,
    mayManage: access.manage && channel.kind === "channel",
    mayDelete: access.admin && channel.kind === "channel" && !channel.general,
    ...(!!channel.name_cipher && { nameCipher: channel.name_cipher }),
    ...(channel.kind === "direct" && { receipts }),
    icon: channel.icon ?? null,
    description: channel.description ?? null,
    linkedPage,
    rules: channelRules(channel),
    joined: !leftPublic(read, channel),
    mutedUntil: snoozedUntil(read),
    mayPostTop: access.top && !channel.archived_at,
    mayReply: access.reply && !channel.archived_at,
    mayAlsoChannel: access.also && !channel.archived_at,
    mayMentionChannel: access.channelMention,
    mayCall: access.call && !channel.archived_at,
    mayAdmin: access.channelAdmin && channel.kind === "channel",
    ...(isVoiceRoom(channel) && { voicePeople }),
  };
}
// The summaries of conversations of one workspace the person may read: a
// fixed number of statements for all of them, besides those of the linked
// pages' rights and of the voice rooms' calls.
async function summaries(user: Identity, workspaceId: string, conversations: { channel: ChatChannel; access: ChatAccess }[]): Promise<ChannelSummary[]> {
  if (!conversations.length) return [];
  const channels = conversations.map((c) => c.channel);
  const ids = channels.map((c) => c.id);
  const reads = await readStates(user.id, ids);
  const unread = await unreadCounts(user.id, channels);
  const members = await memberLists(channels.filter(showsMembers).map((c) => c.id));
  const receipts = await readReceipts(user.id, channels.filter((c) => c.kind === "direct").map((c) => c.id));
  const pages = await linkedPages(user, workspaceId, channels);
  const voice = new Map<string, { id: string; name: string }[]>();
  for (const channel of channels) if (isVoiceRoom(channel)) voice.set(channel.id, await voiceRoomPeople(channel.id));
  return conversations.map(({ channel, access }) =>
    summaryFrom(channel, access, {
      read: reads.get(channel.id),
      unread: unread.get(channel.id)!,
      members: members.get(channel.id),
      receipts: receipts?.get(channel.id),
      linkedPage: (channel.linked_page_id && pages.get(channel.linked_page_id)) || null,
      voicePeople: voice.get(channel.id),
    }),
  );
}
const summary = async (user: Identity, channel: ChatChannel, access: ChatAccess) => (await summaries(user, channel.workspace_id, [{ channel, access }]))[0];

// GET /api/chat/channels: the conversations of the workspace this person
// may read – the channels of the spaces (each space's "Allgemein" made
// when chat is on) and the direct conversations – with unread counts.
// Every open tab asks for it after every message: read for all
// conversations at once, never one by one.
export async function listChannels(user: Identity, workspaceId: string) {
  await requireChatPerson(user, uuid.parse(workspaceId));
  const enabled = await chatEnabled(workspaceId);
  const stored = async () => await all<ChatChannel>("SELECT * FROM chat_channels WHERE workspace_id=? ORDER BY kind,general DESC,lower(COALESCE(name,'')),created_at,id", workspaceId);
  let rows = await stored();
  if (enabled && user.apiScope !== "read" && (await addGenerals(user, workspaceId, rows))) rows = await stored();
  const listed = await summaries(user, workspaceId, await readableAccess(user, workspaceId, rows));
  // Whose access ended while the list was read sees nothing of what came since.
  const readable = new Set((await readableAccess(user, workspaceId, await stored())).map(({ channel }) => channel.id));
  const channels = listed.filter((c) => c.kind === "channel" && readable.has(c.id));
  const direct = listed.filter((c) => c.kind === "direct" && readable.has(c.id));
  direct.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));
  const retention = await workspaceRetention(workspaceId);
  // "Anzeigen, wenn ich schreibe" (modules/chat/chat-typing.ts).
  const showTyping = await typingShown(user.id);
  return { enabled, retentionDays: retention === null ? null : Number(retention), showTyping, channels, direct };
}
// Makes "Allgemein" in the spaces the person may read that have none among `rows`; whether there were any.
async function addGenerals(user: Identity, workspaceId: string, rows: ChatChannel[]) {
  const having = new Set(rows.flatMap((c) => (c.general && c.space_id) || []));
  let added = false;
  for (const space of await all<Space>("SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", workspaceId)) {
    if (having.has(space.id) || !(await spaceRole(user, space))) continue;
    await ensureGeneral(space);
    added = true;
  }
  return added;
}
// The conversations with unread messages that notify, across the person's
// workspaces, newest first (the app's "Chat" widget, #1158): `count` as the
// sidebar's badge counts it (modules/chat/chat-client.ts badgeOf – every unread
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
// In the channel itself (replies only when also sent there), not deleted: as unreadOf() counts.
const VISIBLE = "(m.thread_id IS NULL OR m.also_channel=1) AND m.deleted_at IS NULL";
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
      // Up to the row the access was checked for, as the count.
      const newest = await one<ChatMessageRow & { author_name: string | null }>(
        `SELECT m.*,u.name author_name FROM chat_messages m LEFT JOIN users u ON u.id=m.author_id
         WHERE m.channel_id=? AND m.seq>? AND m.seq<=? AND ${VISIBLE} AND (m.author_id IS NULL OR m.author_id<>?) ORDER BY m.seq DESC LIMIT 1`,
        channel.id,
        read,
        channel.last_seq,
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
            // The newest page ends where the unread count does (unreadCounts), or
            // the "New" line would stand above the wrong message; what came
            // since follows with its own signal.
            input.before ?? Number(channel.last_seq) + 1,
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
    pinned: await pinnedIds(channel.id),
    // More before the first (scrolling back) or after the last (catching up).
    ...(input.after !== undefined ? { hasNewer: more } : { hasOlder: more }),
  };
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
  const words = query.replace(/[^ -\uffff]/g, " ").trim().slice(0, 200).split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return { results: [] };
  const conversations: ChatChannel[] = [];
  for (const channel of await all<ChatChannel>("SELECT * FROM chat_channels WHERE workspace_id=?", workspaceId)) {
    const access = await chatAccess(user, channel);
    if (access.read && !access.encrypted) conversations.push(channel);
  }
  if (!conversations.length) return { results: [] };
  // raw: whole rows, the word search is dialect SQL (sql.instr) and the conversations one JSON list
  const rows = await all<ChatMessageRow>(
    // The text, or the transcript of a video clip it carries (modules/calls/clips.ts).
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
    const name = (row.author_id ? await userName(row.author_id) : null) ?? row.import_author ?? row.webhook_name ?? null;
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

async function plainMessage(user: Identity, messageId: Parameters<typeof uuid.parse>[0]) {
  const found = await requireMessage(user, messageId);
  if (found.message.deleted_at) fail(409, CHAT_TEXTS.deleted);
  if (found.access.encrypted || found.message.text === null) fail(409, "Für verschlüsselte Seiten nicht verfügbar.");
  await requireModuleIn("chat", found.channel.workspace_id);
  return found;
}
const backLink = (channelId: string, messageId: string) => `<p><a href="/${messageLink(channelId, messageId)}">Aus dem Chat</a></p>`;

// chat.toTask: a record in a database the person may add to (by default
// their capture database, modules/capture/capture.ts) with the message as its text and
// a link back.
const messageToTaskInput = z.object({ messageId: uuid, databaseId: uuid.optional(), title: z.string().trim().max(300).optional() });
export async function messageToTask(user: Identity, input: Parameters<typeof messageToTaskInput.parse>[0]) {
  const b = messageToTaskInput.parse(input);
  const { message, channel } = await plainMessage(user, b.messageId);
  let databaseId = b.databaseId;
  if (!databaseId)
    databaseId = (
      await orm
        .select({ page_id: captureTargetsTable.page_id })
        .from(captureTargetsTable)
        .where(and(eq(captureTargetsTable.user_id, user.id), eq(captureTargetsTable.workspace_id, channel.workspace_id)))
        .limit(1)
    )[0]?.page_id;
  if (!databaseId) fail(400, "Wähle eine Datenbank für die Aufgabe.");
  const database = await one<Page>("SELECT * FROM pages WHERE id=?", databaseId!);
  if (!database || database.workspace_id !== channel.workspace_id) fail(404, "Seite nicht gefunden.");
  const text = await readableText(user, channel.workspace_id, message.text!);
  const command = registeredCommandRunner();
  const created = z.object({ id: z.string(), rowId: z.string() }).parse(await command(user, { action: "capture.record", pageId: databaseId!, title: b.title || undefined, text, article: backLink(channel.id, message.id) }, true));
  await orm.insert(chatLinksTable).values({ message_id: message.id, page_id: created.id, row_id: created.rowId, created_by: user.id, created_at: Date.now() }).onConflictDoNothing();
  chatsChanged([channel.id]);
  return { pageId: created.id, rowId: created.rowId };
}
// chat.toPage: a document with the message as its content and a link back.
const messageToPageInput = z.object({ messageId: uuid, spaceId: uuid.optional(), parentId: uuid.optional(), title: z.string().trim().min(1).max(300).optional() });
export async function messageToPage(user: Identity, input: Parameters<typeof messageToPageInput.parse>[0]) {
  const b = messageToPageInput.parse(input);
  const { message, channel } = await plainMessage(user, b.messageId);
  const spaceId = b.spaceId ?? channel.space_id;
  if (!spaceId) fail(400, "Wähle einen Bereich für die Seite.");
  const text = await readableText(user, channel.workspace_id, message.text!);
  const title = b.title || text.split("\n")[0].replace(/[#*_`>~]/g, "").trim().slice(0, 120) || "Aus dem Chat";
  const command = registeredCommandRunner();
  const created = z.object({ id: z.string() }).parse(await command(user, { action: "page.create", workspaceId: channel.workspace_id, spaceId, ...(!!b.parentId && { parentId: b.parentId }), title, kind: "document" }, true));
  const { markdownToHtml } = await import("@/modules/import-export/markdown-import");
  const { storedDocument } = await import("@/modules/document-model/document-server");
  const stored = storedDocument(`${markdownToHtml(text)}${backLink(channel.id, message.id)}`);
  await orm
    .insert(documentsTable)
    .values({ page_id: created.id, state: stored.state, html: stored.html })
    .onConflictDoUpdate({ target: documentsTable.page_id, set: { state: q`excluded.state`, html: q`excluded.html` } });
  await orm.insert(chatLinksTable).values({ message_id: message.id, page_id: created.id, row_id: null, created_by: user.id, created_at: Date.now() }).onConflictDoNothing();
  chatsChanged([channel.id]);
  return { pageId: created.id };
}

// ---- Retention ----

// chat.retention: the workspace's owners keep messages for this many days
// (null: for good, the default); older ones are deleted by
// pruneChatMessages (the retention worker, modules/documents/version-history.ts).
const setChatRetentionInput = z.object({ workspaceId: uuid, days: z.number().int().min(1).max(CHAT_LIMITS.retentionMax).nullable() });
export async function setChatRetention(user: Identity, input: Parameters<typeof setChatRetentionInput.parse>[0]) {
  const b = setChatRetentionInput.parse(input);
  const role = await requireChatPerson(user, b.workspaceId);
  if (role !== "owner") fail(403, CHAT_TEXTS.retentionOwners);
  await orm.update(workspacesTable).set({ chat_retention_days: b.days }).where(eq(workspacesTable.id, b.workspaceId));
  await audit(user.id, "chat.retention", b.workspaceId, b.days === null ? "unlimited" : `${b.days}`);
  return { retentionDays: b.days };
}
// GET /api/chat/retention: how long the workspace keeps messages, and
// whether this person may change it (its owners).
export async function chatRetention(user: Identity, workspaceId: string) {
  const role = await requireChatPerson(user, workspaceId);
  const days = await workspaceRetention(workspaceId);
  return { retentionDays: days === null ? null : Number(days), mayChange: role === "owner" && user.apiScope !== "read" };
}
// Deletes what is older than its conversation keeps – the workspace's
// retention, or a channel's own when shorter (schema 185,
// modules/chat/chat-rules.ts effectiveRetention): a message with its thread once
// the thread's last reply is that old too; older replies of a thread that
// goes on on their own. Their notifications go with them. Returns how many
// messages went.
// raw: a bulk step over every conversation with a retention (their ids as one JSON list
// parameter, the correlated reply count, the notifications' link built from two columns)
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
    if (shortest) await sweepChatFiles(now, now - shortest * 86_400_000);
  }
  return removed;
}

// ---- Export (workspace archive, modules/import-export/archive.ts) ----

// The archive export itself is a leaf (modules/chat/chat-archive.ts), so
// the archive does not import this file; re-exported here for its callers.
export { chatArchive } from "./chat-archive";

// ---- Account merge (modules/auth/account-merge.ts) ----

// The merge step itself is a leaf (modules/chat/chat-rekey.ts), so the
// merge does not import this file; re-exported here for its callers.
export { rekeyDirectConversations } from "./chat-rekey";

// ---- Commands (modules/api/api.ts) ----

type Command = { run: (user: Identity, b: Parameters<CommandRunner>[1]) => ReturnType<CommandRunner>; audited: boolean };
// Each command and whether the activity log records it. Private ones leave
// no trace (each message would be one); what changes a channel or deletes
// someone else's message is logged.
const CHAT_COMMANDS = {
  "chat.channel.create": { run: createChannel, audited: true },
  "chat.channel.update": { run: updateChannel, audited: true },
  "chat.channel.delete": { run: deleteChannel, audited: true },
  "chat.channel.members": { run: channelMembers, audited: true },
  "chat.channel.leave": { run: leaveChannel, audited: true },
  // modules/chat/chat-settings.ts (schema 185).
  "chat.channel.join": { run: joinChannel, audited: false },
  "chat.channel.admins": { run: setChannelAdmins, audited: true },
  "chat.dm.open": { run: openDirect, audited: false },
  "chat.send": { run: (user, b) => sendMessage(user, b), audited: false },
  "chat.edit": { run: editMessage, audited: false },
  "chat.delete": { run: deleteMessage, audited: true },
  "chat.react": { run: reactToMessage, audited: false },
  "chat.read": { run: readChannel, audited: false },
  "chat.notify": { run: (user, b) => setNotifyLevel(user, b), audited: false },
  "chat.toTask": { run: messageToTask, audited: true },
  "chat.toPage": { run: messageToPage, audited: true },
  "chat.retention": { run: setChatRetention, audited: true },
  // modules/chat/chat-extras.ts (schema 171).
  "chat.pin": { run: pinMessage, audited: true },
  "chat.schedule": { run: (user, b) => scheduleMessage(user, b), audited: false },
  "chat.schedule.cancel": { run: cancelScheduled, audited: false },
  "chat.remind": { run: (user, b) => remindOfMessage(user, b), audited: false },
  "chat.receipts": { run: setReceipts, audited: false },
  // modules/chat/chat-presence.ts (schema 172).
  "chat.status": { run: (user, b) => setStatus(user, b), audited: false },
  "chat.dnd": { run: (user, b) => setDoNotDisturb(user, b), audited: false },
  "chat.quiet": { run: setQuietHours, audited: false },
  // modules/chat/chat-typing.ts (schema 183).
  "chat.typing": { run: (user, b) => setTyping(user, b), audited: false },
  "chat.showTyping": { run: setTypingShown, audited: false },
  // modules/chat/chat-webhooks.ts (schema 207).
  "chat.webhook.create": { run: createWebhook, audited: true },
  "chat.webhook.regenerate": { run: regenerateWebhook, audited: true },
  "chat.webhook.revoke": { run: revokeWebhook, audited: true },
} satisfies Record<string, Command>;
export type ChatAction = keyof typeof CHAT_COMMANDS;
export const isChatAction = (action: string): action is ChatAction => Object.hasOwn(CHAT_COMMANDS, action);
export const UNAUDITED_CHAT_ACTIONS = new Set<string>(Object.entries(CHAT_COMMANDS).flatMap(([action, c]) => (c.audited ? [] : [action])));

export async function chatCommand(user: Identity, action: ChatAction, b: Parameters<CommandRunner>[1]): ReturnType<CommandRunner> {
  return await CHAT_COMMANDS[action].run(user, b);
}
