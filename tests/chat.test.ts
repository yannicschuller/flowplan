// Chat (#951, modules/chat/chat.ts): the feature switch (off until a workspace's
// owners switch it on), channels per space with the space's rights,
// "Allgemein" in every space, private channels, direct conversations,
// threads, edits and deletions, reactions, unread counts, mentions and
// notification levels, page references that never give away a title,
// encrypted spaces, attachments through the media library, search,
// retention, the live signal, MCP, the archive export and account merge
// and deletion – and that guests, share links and non-members see nothing.
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import type { McpArguments } from "./helpers/mcp-response";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isZodRejection, rejectionMessage, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-"));
process.env.APP_URL = "https://flowplan.example.test";
const { all, id, one, run, SCHEMA_VERSION, tableColumns } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const chat = { ...(await import("../modules/chat/chat")), ...(await import("../modules/chat/chat-access")), ...(await import("../modules/chat/chat-messages")) };
const { CHAT_LIMITS } = await import("../modules/chat/chat-client");
const { readableFile } = await import("../modules/files/file-access");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");
const { isNotificationLink, notificationUrl } = await import("../modules/ui/page-location");
const { storedWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const { OPT_IN_MODULES } = await import("../modules/instance/feature-modules");
const { proposeFeatures } = await import("../modules/feature-modules/feature-assistant/rules");

async function account(name: string, admin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: admin, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(as: Identity, input: Input) => await api.command(as, input);
const status = async <T>(fn: () => T) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? (isZodRejection(e) ? 400 : "Missing rejection status");
  }
};
const message = async <T>(fn: () => T) => {
  try {
    await fn();
    return "";
  } catch (e) {
    return rejectionMessage(e);
  }
};

const olga = await account("Olga"),
  ed = await account("Ed"),
  vera = await account("Vera"),
  gus = await account("Gus"),
  out = await account("Outsider"),
  admin = await account("Admin", true);
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
// A guest of the workspace: a page shared with them, nothing else.
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
// Olga's private space: nobody else reads it.
const secretSpace = createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Geheim", private: true })).id;
const secretPage = createdResult(await act(olga, { action: "page.create", workspaceId: wid, spaceId: secretSpace, title: "Übernahmepläne" })).id;
const openPage = createdResult(await act(olga, { action: "page.create", workspaceId: wid, spaceId: team, title: "Handbuch" })).id;
const notificationsOf = async (user: Identity) =>
  await all<{ kind: string; subtype: string; link: string; push_only: number | null; body: string; excerpt: string | null }>(
    "SELECT kind,subtype,link,push_only,body,excerpt FROM notifications WHERE user_id=? AND link LIKE '#chat/%' ORDER BY created_at,seq",
    user.id,
  );
const clearNotifications = async () => await run("DELETE FROM notifications WHERE link LIKE '#chat/%'");
const general = async (as: Identity, spaceId = team) => (await chat.listChannels(as, wid)).channels.find((c) => c.general && c.spaceId === spaceId)!;
const send = async (as: Identity, channelId: string, text: string, extra: { threadId?: string; alsoChannel?: boolean; messageId?: string } = {}) =>
  (z.object({ message: z.object({ id: z.string(), seq: z.number() }) }).parse(await act(as, { action: "chat.send", channelId, text, ...extra }))).message;

test("schema 169: the chat tables, workspaces.modules_on and chat_retention_days", async () => {
  // 169 brought the chat; later schemas keep it (170: calls, #952).
  assert.ok(SCHEMA_VERSION >= 169);
  for (const table of ["chat_channels", "chat_members", "chat_messages", "chat_reactions", "chat_reads", "chat_attachments", "chat_links"])
    assert.ok(await one(`SELECT 1 FROM ${table} WHERE 1=0 UNION SELECT 1`), table);
  const columns = await tableColumns("workspaces");
  assert.ok(columns.includes("modules_on") && columns.includes("chat_retention_days"));
});

test("chat is off until the workspace's owners switch it on", async () => {
  assert.ok(OPT_IN_MODULES.includes("chat"));
  assert.ok((await storedWorkspaceModules(wid)).off.includes("chat"));
  const list = await chat.listChannels(olga, wid);
  assert.equal(list.enabled, false);
  // No "Allgemein" made while off, and nothing new.
  assert.equal(list.channels.length, 0);
  assert.equal(await message(() => act(olga, { action: "chat.channel.create", spaceId: team, name: "Projekt" })), "Der Chat ist in diesem Arbeitsbereich ausgeschaltet.");
  assert.equal(localizedMessage("Der Chat ist in diesem Arbeitsbereich ausgeschaltet.", "en"), "Chat is switched off in this workspace.");
  // Only owners switch it on.
  assert.equal(await status(() => act(ed, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] })), 403);
  const on = z.object({ workspaceOff: z.array(z.string()) }).parse(await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] }));
  assert.ok(!on.workspaceOff.includes("chat"));
  assert.equal((await one<{ modules_on: string }>("SELECT modules_on FROM workspaces WHERE id=?", wid))!.modules_on, '["chat"]');
  // Switching another block off keeps chat on (the lists are separate).
  await act(olga, { action: "workspace.modules", workspaceId: wid, turnOff: ["forms"] });
  // (Calls, #952, scheduled meetings and guest links, #953, booking pages, #1655, are off until
  // switched on as well.)
  assert.deepEqual((await storedWorkspaceModules(wid)).off, ["forms", "calls", "scheduling", "guestlinks", "appointments"]);
  await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["forms"] });
  assert.equal((await chat.listChannels(olga, wid)).enabled, true);
  // The feature assistant proposes it for teams, not for people alone.
  assert.ok(!proposeFeatures({ team: "team" }).off.includes("chat"));
  assert.ok(proposeFeatures({ team: "alone" }).off.includes("chat"));
});

test("every space has its channel \"Allgemein\" for those who may read the space", async () => {
  const mine = await chat.listChannels(olga, wid);
  const generals = mine.channels.filter((c) => c.general);
  assert.deepEqual(generals.map((c) => c.spaceId).sort(), [team, secretSpace].sort());
  // Listed again: still one per space.
  await chat.listChannels(olga, wid);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM chat_channels WHERE general=1"))!.n), 2);
  // Vera sees the team's, not the private space's.
  const veras = await chat.listChannels(vera, wid);
  assert.deepEqual(veras.channels.map((c) => c.spaceId), [team]);
  const g = await general(olga);
  assert.equal(g.name, null);
  assert.equal(g.notify, "mentions");
  // "Allgemein" can be neither renamed, archived nor deleted.
  assert.equal(await message(() => act(olga, { action: "chat.channel.update", channelId: g.id, name: "Neu" })), chat.CHAT_TEXTS.general);
  assert.equal(await status(() => act(olga, { action: "chat.channel.delete", channelId: g.id })), 409);
  // Its topic can change.
  await act(ed, { action: "chat.channel.update", channelId: g.id, topic: "Alles rund um die Firma" });
  assert.equal((await general(vera)).topic, "Alles rund um die Firma");
});

test("guests, outsiders and share links see no chat", async () => {
  assert.equal(await status(() => chat.listChannels(gus, wid)), 403);
  assert.equal(await status(() => chat.listChannels(out, wid)), 403);
  const g = await general(olga);
  for (const who of [gus, out]) {
    assert.equal(await status(() => chat.channelMessages(who, { channelId: g.id })), 404);
    assert.equal(await status(() => act(who, { action: "chat.send", channelId: g.id, text: "Hallo" })), 404);
    assert.equal(await status(() => chat.searchChat(who, wid, "Hallo")), 403);
  }
  // A guest cannot be written to directly either.
  assert.equal(await status(() => act(olga, { action: "chat.dm.open", workspaceId: wid, userIds: [gus.id] })), 400);
  assert.deepEqual(await chat.readableChats(gus, wid, [g.id]), []);
});

test("rights: readers post (comment rights), editors create channels, managers delete others' messages", async () => {
  const g = await general(vera);
  assert.equal(g.mayPost, true);
  assert.equal(g.mayManage, false);
  const hello = await send(vera, g.id, "Hallo zusammen");
  assert.equal(hello.seq, 1);
  // A read-only API token reads, never posts.
  const readToken: Identity = { ...vera, apiScope: "read" };
  assert.equal((await chat.channelMessages(readToken, { channelId: g.id })).messages.length, 1);
  assert.equal(await status(() => act(readToken, { action: "chat.send", channelId: g.id, text: "x" })), 403);
  // Creating channels: who may edit the space.
  assert.equal(await message(() => act(vera, { action: "chat.channel.create", spaceId: team, name: "Projekt" })), chat.CHAT_TEXTS.noManage);
  const project = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "Projekt" })).id;
  assert.equal(await status(() => act(ed, { action: "chat.channel.create", spaceId: team, name: "projekt" })), 409);
  // Not in a space one cannot read.
  assert.equal(await status(() => act(ed, { action: "chat.channel.create", spaceId: secretSpace, name: "X" })), 403);
  // Editing: own messages only, for good, marked as edited.
  assert.equal(await message(() => act(ed, { action: "chat.edit", messageId: hello.id, text: "Fremd" })), chat.CHAT_TEXTS.notOwn);
  const edited = (z.object({ message: z.object({ editedAt: z.number(), text: z.string() }) }).parse(await act(vera, { action: "chat.edit", messageId: hello.id, text: "Hallo alle" }))).message;
  assert.ok(edited.editedAt);
  assert.equal(edited.text, "Hallo alle");
  // Deleting others' messages: who manages the space (Olga), not an editor.
  const eds = await send(ed, project, "Erste Nachricht");
  assert.equal(await status(() => act(vera, { action: "chat.delete", messageId: eds.id })), 403);
  await act(olga, { action: "chat.delete", messageId: eds.id });
  const after = (await chat.channelMessages(ed, { channelId: project })).messages[0];
  assert.equal(after.deleted, true);
  assert.equal(after.text, null);
  assert.ok(await one("SELECT 1 x FROM audit WHERE action='chat.delete.other' AND resource_id=?", project), "deleting someone else's message is logged");
  // Own messages: always.
  const own = await send(vera, g.id, "Weg damit");
  await act(vera, { action: "chat.delete", messageId: own.id });
  assert.equal(await status(() => act(vera, { action: "chat.edit", messageId: own.id, text: "doch" })), 409);
  // Deleting a channel: managers only; "Projekt" goes with its messages.
  assert.equal(await status(() => act(ed, { action: "chat.channel.delete", channelId: project })), 403);
  await act(olga, { action: "chat.channel.delete", channelId: project });
  assert.equal(await one("SELECT 1 FROM chat_messages WHERE channel_id=?", project), undefined);
  // Archived: readable, no new messages.
  const old = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "Alt" })).id;
  await act(ed, { action: "chat.channel.update", channelId: old, archived: true });
  assert.equal(await message(() => act(ed, { action: "chat.send", channelId: old, text: "x" })), chat.CHAT_TEXTS.archived);
  // Losing access to the space ends access to its channels.
  await run("UPDATE spaces SET visibility='private' WHERE id=?", team);
  assert.equal(await status(() => chat.channelMessages(vera, { channelId: g.id })), 404);
  await run("UPDATE spaces SET visibility='team' WHERE id=?", team);
});

test("private channels: only their members", async () => {
  const channelId = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "Vertraulich", private: true })).id;
  assert.equal(await status(() => chat.channelMessages(vera, { channelId })), 404);
  assert.ok(!(await chat.listChannels(vera, wid)).channels.some((c) => c.id === channelId));
  // Olga (workspace owner) is no member either.
  assert.ok(!(await chat.listChannels(olga, wid)).channels.some((c) => c.id === channelId));
  await send(ed, channelId, "Nur für uns");
  assert.equal(await status(() => act(vera, { action: "chat.send", channelId, text: "rein" })), 404);
  // Only people who may read the space and are full members come in.
  assert.equal(await status(() => act(ed, { action: "chat.channel.members", channelId, add: [gus.id] })), 400);
  assert.equal(await status(() => act(ed, { action: "chat.channel.members", channelId, add: [out.id] })), 400);
  await act(ed, { action: "chat.channel.members", channelId, add: [vera.id] });
  assert.equal((await chat.channelMessages(vera, { channelId })).messages.length, 1);
  const listed = (await chat.listChannels(vera, wid)).channels.find((c) => c.id === channelId)!;
  assert.deepEqual(listed.members?.map((m) => m.name), ["Ed", "Vera"]);
  // Removing others: who may edit the space; leaving: anyone.
  assert.equal(await status(() => act(vera, { action: "chat.channel.members", channelId, remove: [ed.id] })), 403);
  await act(vera, { action: "chat.channel.leave", channelId });
  assert.equal(await status(() => chat.channelMessages(vera, { channelId })), 404);
});

test("direct conversations: their members only, one per group of people", async () => {
  const directConversation = z.looseObject({ id: z.string(), created: z.boolean() });
  const first = directConversation.parse(await act(olga, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id] }));
  assert.equal(first.created, true);
  const again = directConversation.parse(await act(vera, { action: "chat.dm.open", workspaceId: wid, userIds: [olga.id] }));
  assert.deepEqual(again, { id: first.id, created: false });
  await clearNotifications();
  await send(olga, first.id, "Hast du kurz Zeit?");
  assert.equal(await status(() => chat.channelMessages(ed, { channelId: first.id })), 404);
  // Vera hears of it – push only by default (the inbox stays calm).
  const told = await notificationsOf(vera);
  assert.equal(told.length, 1);
  assert.equal(told[0].kind, "chat");
  assert.equal(told[0].subtype, "chat_message");
  assert.equal(told[0].push_only, 1);
  assert.equal(told[0].excerpt, "Hast du kurz Zeit?");
  assert.equal(localizedMessage(told[0].body, "en"), "Olga sent you a message");
  assert.ok(isNotificationLink(told[0].link));
  assert.equal(notificationUrl({ page_id: null, link: told[0].link }), `/${told[0].link}`);
  // Unread for Vera, read after chat.read.
  const dm = (await chat.listChannels(vera, wid)).direct.find((c) => c.id === first.id)!;
  assert.equal(dm.unread, 1);
  assert.deepEqual(dm.members?.map((m) => m.name).sort(), ["Olga", "Vera"]);
  await act(vera, { action: "chat.read", channelId: first.id });
  assert.equal((await chat.channelInfo(vera, first.id)).unread, 0);
  // A group conversation; at most CHAT_LIMITS.direct people.
  const group = createdResult(await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [olga.id, vera.id] }));
  assert.notEqual(group.id, first.id);
  assert.equal(await status(() => act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: Array.from({ length: CHAT_LIMITS.direct }, () => id()) })), 400);
  // Muted: no notification.
  await act(vera, { action: "chat.notify", channelId: first.id, level: "muted" });
  await clearNotifications();
  await send(olga, first.id, "Noch da?");
  assert.equal((await notificationsOf(vera)).length, 0);
});

test("mentions notify who may read the conversation; @channel only its readers", async () => {
  const g = await general(olga);
  await clearNotifications();
  // Ed is mentioned; Gus (guest) and the outsider are not told.
  const m = await send(olga, g.id, `Bitte schau mal <@${ed.id}> und <@${gus.id}> und <@${out.id}>`);
  const eds = await notificationsOf(ed);
  assert.equal(eds.length, 1);
  assert.equal(eds[0].kind, "mention");
  assert.equal(eds[0].subtype, "chat_mention");
  assert.equal(eds[0].excerpt, "Bitte schau mal @Ed und @Gus und @Outsider");
  assert.equal(localizedMessage(eds[0].body, "en"), "Olga mentioned you in “#Allgemein”");
  assert.equal((await notificationsOf(gus)).length, 0);
  assert.equal((await notificationsOf(out)).length, 0);
  // Ordinary messages in a channel notify nobody by default …
  await clearNotifications();
  await send(olga, g.id, "Ganz normal");
  assert.equal((await notificationsOf(ed)).length + (await notificationsOf(vera)).length, 0);
  // … except who set the channel to "all"; "muted" silences mentions.
  await act(ed, { action: "chat.notify", channelId: g.id, level: "all" });
  await act(vera, { action: "chat.notify", channelId: g.id, level: "muted" });
  await send(olga, g.id, `Für alle <@${vera.id}>`);
  assert.equal((await notificationsOf(ed)).length, 1);
  assert.equal((await notificationsOf(vera)).length, 0);
  await act(vera, { action: "chat.notify", channelId: g.id, level: null });
  await act(ed, { action: "chat.notify", channelId: g.id, level: null });
  // @channel: everyone who may read it (not the guest), once.
  await clearNotifications();
  await send(olga, g.id, "<!channel> Teammeeting um 10");
  assert.equal((await notificationsOf(ed)).length, 1);
  assert.equal((await notificationsOf(vera)).length, 1);
  assert.equal((await notificationsOf(gus)).length, 0);
  // Unread mentions count.
  const info = await chat.channelInfo(ed, g.id);
  assert.ok(info.mentions >= 2);
  // An edit notifies only who it newly mentions.
  await clearNotifications();
  await act(olga, { action: "chat.edit", messageId: m.id, text: `Bitte schau mal <@${ed.id}> und <@${vera.id}>` });
  assert.equal((await notificationsOf(ed)).length, 0);
  assert.equal((await notificationsOf(vera)).length, 1);
  // Deleting the message takes its notifications along.
  await act(olga, { action: "chat.delete", messageId: m.id });
  assert.equal((await notificationsOf(vera)).length, 0);
  // Push checks the conversation again.
  assert.equal(await chat.chatLinkReadable(ed.id, chat.messageLink(g.id, m.id)), false);
  // A link to the conversation alone (a call's ring) reads as the conversation.
  assert.equal(await chat.chatLinkReadable(ed.id, `#chat/${g.id}`), true);
  assert.equal(await chat.chatLinkReadable(ed.id, `chat/${g.id}`), false, "only a link (#…)");
  assert.equal(await chat.chatLinkReadable(ed.id, "#chat"), false, "the overview is no conversation");
});

test("threads: replies, also sent to the channel, participants notified", async () => {
  const g = await general(olga);
  const parent = await send(ed, g.id, "Wer übernimmt das Protokoll?");
  await clearNotifications();
  await send(vera, g.id, "Ich!", { threadId: parent.id });
  await send(olga, g.id, "Danke, Vera", { threadId: parent.id, alsoChannel: true });
  // Ed (who started it) and Vera (who answered) hear of the replies.
  assert.equal((await notificationsOf(ed)).filter((n) => n.kind === "chat").length, 2);
  assert.equal((await notificationsOf(vera)).filter((n) => n.kind === "chat").length, 1);
  const thread = await chat.threadMessages(olga, parent.id);
  assert.equal(thread.parent.replyCount, 2);
  assert.deepEqual(thread.replies.map((r) => r.text), ["Ich!", "Danke, Vera"]);
  // In the channel: the parent and the reply also sent there, not the other.
  const texts = (await chat.channelMessages(olga, { channelId: g.id })).messages.map((m) => m.text);
  assert.ok(texts.includes("Danke, Vera") && !texts.includes("Ich!"));
  // One level only.
  assert.equal(await message(() => send(olga, g.id, "tief", { threadId: thread.replies[0].id })), chat.CHAT_TEXTS.threadDepth);
});

test("pages of the conversation's messages: cursors, reactions, read marks", async () => {
  const channelId = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "Seiten" })).id;
  for (let i = 1; i <= 7; i++) await send(ed, channelId, `Nachricht ${i}`);
  const latest = await chat.channelMessages(vera, { channelId, limit: 3 });
  assert.deepEqual(latest.messages.map((m) => m.text), ["Nachricht 5", "Nachricht 6", "Nachricht 7"]);
  assert.equal("hasOlder" in latest && latest.hasOlder, true);
  const older = await chat.channelMessages(vera, { channelId, before: latest.messages[0].seq, limit: 10 });
  assert.deepEqual(older.messages.map((m) => m.text), ["Nachricht 1", "Nachricht 2", "Nachricht 3", "Nachricht 4"]);
  assert.equal("hasOlder" in older && older.hasOlder, false);
  const newer = await chat.channelMessages(vera, { channelId, after: 5 });
  assert.deepEqual(newer.messages.map((m) => m.seq), [6, 7]);
  assert.equal(latest.channel.unread, 7);
  await act(vera, { action: "chat.read", channelId, seq: 4 });
  assert.equal((await chat.channelInfo(vera, channelId)).unread, 3);
  // A read mark never goes back, nor beyond the last message.
  await act(vera, { action: "chat.read", channelId, seq: 2 });
  await act(vera, { action: "chat.read", channelId, seq: 999 });
  assert.equal((await chat.channelInfo(vera, channelId)).unread, 0);
  // Reactions.
  const target = latest.messages[2];
  await act(vera, { action: "chat.react", messageId: target.id, emoji: "👍" });
  await act(olga, { action: "chat.react", messageId: target.id, emoji: "👍" });
  const r = (z.object({ reactions: z.array(z.looseObject({ emoji: z.string(), count: z.number(), mine: z.boolean() })) }).parse(await act(olga, { action: "chat.react", messageId: target.id, emoji: "🎉" }))).reactions;
  assert.deepEqual(r, [{ emoji: "👍", count: 2, mine: true }, { emoji: "🎉", count: 1, mine: true }]);
  assert.equal(await status(() => act(olga, { action: "chat.react", messageId: target.id, emoji: "nope" })), 400);
  // A repeated send with the same id stores one message.
  const messageId = id();
  const a = await send(ed, channelId, "einmal", { messageId });
  const b = await send(ed, channelId, "einmal", { messageId });
  assert.equal(a.seq, b.seq);
  assert.equal(await status(() => send(vera, channelId, "fremd", { messageId })), 409);
  // Limits.
  assert.equal(await status(() => act(ed, { action: "chat.send", channelId, text: "x".repeat(CHAT_LIMITS.text + 1) })), 400);
  assert.equal(await message(() => send(ed, channelId, "   ")), chat.CHAT_TEXTS.empty);
  assert.equal(await status(() => act(ed, { action: "chat.send", channelId: "nope", text: "x" })), 400);
});

test("page references never give away a title the reader cannot open", async () => {
  const g = await general(olga);
  await send(olga, g.id, `Siehe <#page:${openPage}> und <#page:${secretPage}>`);
  const olgas = await chat.channelMessages(olga, { channelId: g.id });
  assert.equal(olgas.refs.pages[openPage]?.title, "Handbuch");
  assert.equal(olgas.refs.pages[secretPage]?.title, "Übernahmepläne");
  const veras = await chat.channelMessages(vera, { channelId: g.id });
  assert.equal(veras.refs.pages[openPage]?.title, "Handbuch");
  assert.equal(veras.refs.pages[secretPage], null);
  assert.ok(!JSON.stringify(veras).includes("Übernahmepläne"));
  // The notification line has no title either.
  await clearNotifications();
  await send(olga, g.id, `<@${vera.id}> lies <#page:${secretPage}>`);
  const [n] = await notificationsOf(vera);
  assert.ok(!JSON.stringify(n).includes("Übernahmepläne"));
});

test("encrypted spaces: ciphertext only, never searched, nothing made of it", async () => {
  const vault = createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Tresor" })).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  const g = await general(ed, vault);
  assert.equal(g.encrypted, true);
  assert.equal(await message(() => send(ed, g.id, "Klartext")), chat.CHAT_TEXTS.cipherNeeded);
  const cipher = JSON.stringify({ v: 1, d: Buffer.from("geheim").toString("base64") });
  await clearNotifications();
  const m = (z.object({ message: z.object({ id: z.string(), cipher: z.string(), text: z.null() }) }).parse(await act(ed, { action: "chat.send", channelId: g.id, cipher, mentions: [vera.id] }))).message;
  assert.equal(m.cipher, cipher);
  assert.equal(m.text, null);
  // Vera is told, without any text.
  const [n] = await notificationsOf(vera);
  assert.equal(n.subtype, "chat_mention");
  assert.equal(n.excerpt, null);
  assert.equal(await status(() => act(ed, { action: "chat.send", channelId: g.id, cipher: "{\"v\":1,\"d\":\"<html>\"}" })), 400);
  // Elsewhere ciphertext is refused.
  const plainChannel = (await general(ed)).id;
  assert.equal(await message(() => act(ed, { action: "chat.send", channelId: plainChannel, cipher })), chat.CHAT_TEXTS.plainNeeded);
  assert.deepEqual((await chat.searchChat(ed, wid, "geheim")).results, []);
  assert.equal(await status(() => act(ed, { action: "chat.toPage", messageId: m.id })), 409);
  // MCP never hands the ciphertext out.
  const read = await mcp({ ...ed, apiScope: "read" }, "read_chat", { channelId: g.id });
  assert.ok(!read.includes(Buffer.from("geheim").toString("base64")));
  assert.ok(read.includes("encrypted"));
});

test("search: words in conversations the person may read", async () => {
  const dm = createdResult(await act(olga, { action: "chat.dm.open", workspaceId: wid, userIds: [ed.id] }));
  await send(olga, dm.id, "Das Kennwort für den Drucker ist Banane");
  await send(olga, (await general(olga)).id, "Der Drucker im Flur ist kaputt");
  await send(olga, (await general(olga, secretSpace)).id, "Drucker heimlich ersetzen");
  const texts = async (as: Identity) => (await chat.searchChat(as, wid, "drucker")).results.map((r) => r.snippet).sort();
  assert.deepEqual(await texts(olga), ["Das Kennwort für den Drucker ist Banane", "Der Drucker im Flur ist kaputt", "Drucker heimlich ersetzen"]);
  assert.deepEqual(await texts(ed), ["Das Kennwort für den Drucker ist Banane", "Der Drucker im Flur ist kaputt"]);
  assert.deepEqual(await texts(vera), ["Der Drucker im Flur ist kaputt"]);
  assert.deepEqual((await chat.searchChat(vera, wid, "drucker flur")).results.length, 1);
  assert.deepEqual((await chat.searchChat(vera, wid, "  ")).results, []);
});

test("attachments: files of the media library, readable through the conversation", async () => {
  // A file on Olga's private page; Vera cannot read it there.
  const fileId = id();
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fileId, secretPage, "plan.pdf", "application/pdf", 3, olga.id);
  assert.equal(await status(() => readableFile(vera, fileId)), 403);
  // Vera cannot attach what she cannot read.
  const g = await general(olga);
  assert.equal(await message(() => act(vera, { action: "chat.send", channelId: g.id, text: "x", attachments: [fileId] })), chat.CHAT_TEXTS.attachment);
  const m = (z.object({ message: z.object({ id: z.string(), attachments: z.array(z.object({ name: z.string() })) }) }).parse(await act(olga, { action: "chat.send", channelId: g.id, text: "Der Plan", attachments: [fileId] }))).message;
  assert.deepEqual(m.attachments.map((a) => a.name), ["plan.pdf"]);
  assert.equal((await readableFile(vera, fileId)).id, fileId);
  // Not for the guest, and gone with the message.
  assert.equal(await status(() => readableFile(gus, fileId)), 403);
  await act(olga, { action: "chat.delete", messageId: m.id });
  assert.equal(await status(() => readableFile(vera, fileId)), 403);
  // A protected page's file is never attached.
  await run("UPDATE pages SET protected_at=? WHERE id=?", "2026-12-01 00:00:00", secretPage);
  assert.equal(await message(() => act(olga, { action: "chat.send", channelId: g.id, text: "x", attachments: [fileId] })), chat.CHAT_TEXTS.attachment);
  await run("UPDATE pages SET protected_at=NULL WHERE id=?", secretPage);
});

test("a message becomes a task or a page, with a link back", async () => {
  const g = await general(olga);
  const m = await send(ed, g.id, `Angebot für <@${vera.id}> schreiben`);
  const tasks = createdResult(await act(ed, { action: "page.create", workspaceId: wid, spaceId: team, title: "Aufgaben", kind: "database", databaseKind: "tasks" })).id;
  const task = z.object({ pageId: z.string(), rowId: z.string() }).parse(await act(ed, { action: "chat.toTask", messageId: m.id, databaseId: tasks }));
  const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", task.rowId);
  assert.ok(row!.cells.includes("Angebot für @Vera schreiben"));
  const doc = await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", task.rowId);
  assert.ok(doc!.html.includes(`#chat/${g.id}/${m.id}`));
  const page = z.object({ pageId: z.string() }).parse(await act(ed, { action: "chat.toPage", messageId: m.id }));
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.pageId))!.html;
  assert.ok(html.includes("Angebot für @Vera schreiben") && html.includes(`#chat/${g.id}/${m.id}`));
  const view = (await chat.threadMessages(ed, m.id)).parent;
  assert.deepEqual(view.links.map((l) => l.pageId).sort(), [tasks, page.pageId].sort());
  // Vera reads the channel but not the new page? She may (team space): both links.
  assert.equal((await chat.threadMessages(vera, m.id)).parent.links.length, 2);
});

test("retention: owners set it, the worker deletes what is older", async () => {
  assert.equal(await message(() => act(ed, { action: "chat.retention", workspaceId: wid, days: 30 })), chat.CHAT_TEXTS.retentionOwners);
  const channelId = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "Kurzlebig" })).id;
  const old = await send(ed, channelId, "alt");
  const oldReply = await send(vera, channelId, "alte Antwort", { threadId: old.id });
  const lively = await send(ed, channelId, "alt, aber mit neuer Antwort");
  const oldOfLively = await send(vera, channelId, "alte Antwort an lebendigen Thread", { threadId: lively.id });
  await send(vera, channelId, "neue Antwort", { threadId: lively.id });
  const fresh = await send(ed, channelId, "neu");
  const longAgo = Date.now() - 40 * 86_400_000;
  for (const m of [old, oldReply, lively, oldOfLively]) await run("UPDATE chat_messages SET created_at=? WHERE id=?", longAgo, m.id);
  await run("UPDATE chat_messages SET last_reply_at=? WHERE id=?", longAgo, old.id);
  // Unlimited by default: nothing goes.
  assert.equal(await chat.pruneChatMessages(), 0);
  await act(olga, { action: "chat.retention", workspaceId: wid, days: 30 });
  assert.equal((await chat.listChannels(ed, wid)).retentionDays, 30);
  assert.ok((await chat.pruneChatMessages()) >= 3);
  const left = (await all<{ id: string }>("SELECT id FROM chat_messages WHERE channel_id=?", channelId)).map((m) => m.id);
  assert.ok(!left.includes(old.id) && !left.includes(oldReply.id) && !left.includes(oldOfLively.id));
  assert.ok(left.includes(lively.id) && left.includes(fresh.id));
  assert.equal((await chat.threadMessages(ed, lively.id)).parent.replyCount, 1);
  await act(olga, { action: "chat.retention", workspaceId: wid, days: null });
  assert.equal(await status(() => act(olga, { action: "chat.retention", workspaceId: wid, days: 0 })), 400);
});

test("live signal: only conversations the listener may read", async () => {
  const g = await general(olga);
  const secretGeneral = await general(olga, secretSpace);
  const dm = createdResult(await act(olga, { action: "chat.dm.open", workspaceId: wid, userIds: [ed.id] }));
  assert.deepEqual((await chat.readableChats(vera, wid, [g.id, secretGeneral.id, dm.id])).sort(), [g.id]);
  assert.deepEqual((await chat.readableChats(ed, wid, [g.id, secretGeneral.id, dm.id])).sort(), [g.id, dm.id].sort());
  // Another workspace's listener learns nothing.
  const other = await createWorkspace(vera.id, "Privat");
  assert.deepEqual(await chat.readableChats(vera, other, [g.id]), []);
  const live = { ...(await import("../modules/workspaces/workspace-live")), ...(await import("../modules/app-shell/watch-workspace")) };
  const events: string[] = [];
  const stop = live.watchWorkspace(vera, wid, (event) => events.push(event));
  const stopEd = live.watchWorkspace(ed, wid, () => {});
  await send(olga, dm.id, "psst");
  await send(olga, g.id, "für alle");
  await live.tick();
  stop();
  stopEd();
  const signals = events.filter((e) => e.includes("chat")).join("");
  assert.ok(signals.includes(g.id));
  assert.ok(!signals.includes(dm.id));
});

async function mcp(user: Identity, name: string, args: McpArguments) {
  return JSON.stringify(await handleMcpMessage(user, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
}
test("MCP: read and post with the token owner's rights", async () => {
  const reader: Identity = { ...vera, apiScope: "read" };
  const writer: Identity = { ...vera, apiScope: "write" };
  const list = await mcp(reader, "list_chat_channels", { workspaceId: wid });
  const g = await general(vera);
  assert.ok(list.includes(g.id));
  assert.ok(!list.includes((await general(olga, secretSpace)).id));
  assert.ok((await mcp(reader, "post_chat_message", { channelId: g.id, text: "hi" })).includes("may only read"));
  assert.ok((await mcp(writer, "post_chat_message", { channelId: g.id, text: "Hallo von MCP" })).includes("\\\"ok\\\": true"));
  const read = await mcp(reader, "read_chat", { channelId: g.id, limit: 5 });
  assert.ok(read.includes("Hallo von MCP") && read.includes("contentNote"));
  assert.ok((await mcp(reader, "search_chat", { workspaceId: wid, query: "MCP" })).includes("Hallo von MCP"));
  assert.ok((await mcp({ ...gus, apiScope: "read" }, "list_chat_channels", { workspaceId: wid })).includes("isError"));
});

test("the workspace archive carries the readable channels, not direct conversations", async () => {
  const { exportArchive, readZip } = await import("../modules/import-export/archive");
  const entries = await readZip(await exportArchive(vera, wid));
  const text = [...entries.values()].map((v) => v.toString("utf8")).join("\n");
  assert.ok(text.includes("flowplan-chat-1"));
  assert.ok(text.includes("Der Drucker im Flur ist kaputt"));
  assert.ok(!text.includes("Banane"));
  assert.ok(!text.includes("Drucker heimlich ersetzen"));
  const archived = await chat.chatArchive(vera, wid);
  const all = JSON.stringify(archived);
  assert.ok(all.includes("Der Drucker im Flur ist kaputt") && !all.includes("Banane") && !all.includes("heimlich"));
  assert.equal(await chat.chatArchive(gus, wid), undefined);
});

test("account merge and deletion take the chat along", async () => {
  const { USER_REFERENCES, mergeAccounts } = await import("../modules/auth/account-merge");
  for (const key of ["chat_messages.author_id", "chat_members.user_id", "chat_reads.user_id", "chat_reactions.user_id", "chat_channels.created_by"]) assert.equal(USER_REFERENCES[key], "move", key);
  const twin = await account("Ed Zwei");
  await run("INSERT INTO members VALUES(?,?,?)", wid, twin.id, "editor");
  const g = await general(olga);
  const byTwin = await send(twin, g.id, `Hallo <@${olga.id}>`);
  const mention = await send(olga, g.id, `Danke <@${twin.id}>`);
  // A conversation of Ed with his twin, and of the twin with Olga.
  const pair = createdResult(await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [twin.id] }));
  const withOlga = createdResult(await act(twin, { action: "chat.dm.open", workspaceId: wid, userIds: [olga.id] }));
  await send(twin, withOlga.id, "Gruß");
  await mergeAccounts(admin, twin.id, ed.id);
  assert.equal((await one<{ author_id: string }>("SELECT author_id FROM chat_messages WHERE id=?", byTwin.id))!.author_id, ed.id);
  assert.ok((await one<{ text: string }>("SELECT text FROM chat_messages WHERE id=?", mention.id))!.text.includes(ed.id));
  // Olga's conversation with the twin is now the one with Ed …
  const key = [ed.id, olga.id].sort().join(",");
  const keyed = await all<{ id: string }>("SELECT id FROM chat_channels WHERE workspace_id=? AND dm_key=?", wid, key);
  assert.equal(keyed.length, 1);
  assert.ok((await chat.channelMessages(ed, { channelId: withOlga.id })).messages.length >= 1);
  // … and the one of Ed with his twin a conversation with himself.
  assert.equal((await one<{ dm_key: string | null }>("SELECT dm_key FROM chat_channels WHERE id=?", pair.id))!.dm_key, ed.id);
  // Deletion: personal rows go, messages stay under "Gelöschtes Konto".
  const leaving = await account("Lea");
  await run("INSERT INTO members VALUES(?,?,?)", wid, leaving.id, "editor");
  const hers = await send(leaving, g.id, "Tschüss");
  await act(leaving, { action: "chat.react", messageId: hers.id, emoji: "👋" });
  await act(leaving, { action: "chat.dm.open", workspaceId: wid, userIds: [olga.id] });
  await run("UPDATE users SET disabled=1 WHERE id=?", leaving.id);
  const { deleteAccount } = await import("../modules/auth/account-deletion");
  await (await import("../modules/platform/db")).transaction(async () => await deleteAccount(admin, leaving.id));
  for (const table of ["chat_reactions", "chat_reads", "chat_members"]) assert.equal(await one(`SELECT 1 FROM ${table} WHERE user_id=?`, leaving.id), undefined, table);
  const kept = (await chat.threadMessages(olga, hers.id)).parent;
  assert.equal(kept.text, "Tschüss");
  assert.equal(kept.author, null);
});

test("unread counts: replies only when also sent to the channel, deleted ones left out, mentions by person or @channel", async () => {
  const channelId = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "Zählung" })).id;
  // Vera's own message marks what came before as read.
  await send(vera, channelId, "Eigene");
  const first = await send(ed, channelId, "Erste");
  await send(ed, channelId, `Hallo <@${vera.id}>`);
  await send(ed, channelId, "<!channel> alle");
  await send(ed, channelId, "Nur im Thread", { threadId: first.id });
  await send(ed, channelId, `Auch im Kanal <@${vera.id}>`, { threadId: first.id, alsoChannel: true });
  const gone = await send(ed, channelId, `Gelöscht <@${vera.id}>`);
  await act(ed, { action: "chat.delete", messageId: gone.id });
  const info = await chat.channelInfo(vera, channelId);
  assert.deepEqual([info.unread, info.mentions], [4, 3]);
  // The writer's own messages are never unread.
  assert.deepEqual([(await chat.channelInfo(ed, channelId)).unread, (await chat.channelInfo(ed, channelId)).mentions], [0, 0]);
});

test("every new message has its English", () => {
  for (const text of Object.values(chat.CHAT_TEXTS)) assert.notEqual(localizedMessage(text, "en"), text, text);
  for (const body of ["Olga hat dir eine Nachricht geschrieben", "Olga hat in einem Thread geantwortet", "Olga hat in „#Projekt“ geschrieben", "Olga hat dich im Chat erwähnt"])
    assert.notEqual(localizedMessage(body, "en"), body, body);
});
