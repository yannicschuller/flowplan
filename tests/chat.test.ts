// Chat (#951, lib/chat.ts): the feature switch (off until a workspace's
// owners switch it on), channels per space with the space's rights,
// "Allgemein" in every space, private channels, direct conversations,
// threads, edits and deletions, reactions, unread counts, mentions and
// notification levels, page references that never give away a title,
// encrypted spaces, attachments through the media library, search,
// retention, the live signal, MCP, the archive export and account merge
// and deletion – and that guests, share links and non-members see nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-"));
process.env.APP_URL = "https://flowplan.example.test";
// Counts the statements (lib/runtime-metrics.ts).
process.env.FLOWPLAN_METRICS_LOOP = "1";
const { all, id, one, run, SCHEMA_VERSION, tableColumns } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const api = await import("../lib/api");
const chat = await import("../lib/chat");
const { readableFile } = await import("../lib/file-access");
const { handleMcpMessage } = await import("../lib/mcp");
const { localizedMessage } = await import("../lib/i18n-errors");
const { isNotificationLink, notificationUrl } = await import("../lib/page-location");
const { storedWorkspaceModules } = await import("../lib/workspace-modules");
const { OPT_IN_MODULES } = await import("../lib/feature-modules");
const { proposeFeatures } = await import("../lib/feature-assistant/rules");
const { withReadMemo } = await import("../lib/read-memo");
const live = await import("../lib/workspace-live");
const { startRuntimeMetrics } = await import("../lib/runtime-metrics");
const { statementsOf } = await import("./helpers/statement-log");
startRuntimeMetrics();
const statements = () => (globalThis as { flowplanRuntimeMetrics?: { sqlCount: number } }).flowplanRuntimeMetrics?.sqlCount ?? 0;

async function account(name: string, admin = false) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: admin, disabled: 0, created_at: "" } as Identity;
}
type Result = Record<string, unknown> & { id: string };
const act = async (as: Identity, input: Record<string, unknown>) => (await api.command(as, input)) as Result;
const status = async (fn: () => unknown) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return (e as { status?: number }).status ?? ((e as Error).name === "ZodError" ? 400 : String(e));
  }
};
const message = async (fn: () => unknown) => {
  try {
    await fn();
    return "";
  } catch (e) {
    return (e as Error).message;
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
const secretSpace = (await act(olga, { action: "space.create", workspaceId: wid, name: "Geheim", private: true })).id;
const secretPage = (await act(olga, { action: "page.create", workspaceId: wid, spaceId: secretSpace, title: "Übernahmepläne" })).id;
const openPage = (await act(olga, { action: "page.create", workspaceId: wid, spaceId: team, title: "Handbuch" })).id;
const notificationsOf = async (user: Identity) =>
  await all<{ kind: string; subtype: string; link: string; push_only: number | null; body: string; excerpt: string | null }>(
    "SELECT kind,subtype,link,push_only,body,excerpt FROM notifications WHERE user_id=? AND link LIKE '#chat/%' ORDER BY created_at,seq",
    user.id,
  );
const clearNotifications = async () => await run("DELETE FROM notifications WHERE link LIKE '#chat/%'");
const general = async (as: Identity, spaceId = team) => (await chat.listChannels(as, wid)).channels.find((c) => c.general && c.spaceId === spaceId)!;
const send = async (as: Identity, channelId: string, text: string, extra: Record<string, unknown> = {}) =>
  ((await act(as, { action: "chat.send", channelId, text, ...extra })) as unknown as { message: { id: string; seq: number } }).message;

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
  const on = (await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] })) as unknown as { workspaceOff: string[] };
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
  const readToken = { ...vera, apiScope: "read" } as Identity;
  assert.equal((await chat.channelMessages(readToken, { channelId: g.id })).messages.length, 1);
  assert.equal(await status(() => act(readToken, { action: "chat.send", channelId: g.id, text: "x" })), 403);
  // Creating channels: who may edit the space.
  assert.equal(await message(() => act(vera, { action: "chat.channel.create", spaceId: team, name: "Projekt" })), chat.CHAT_TEXTS.noManage);
  const project = (await act(ed, { action: "chat.channel.create", spaceId: team, name: "Projekt" })).id;
  assert.equal(await status(() => act(ed, { action: "chat.channel.create", spaceId: team, name: "projekt" })), 409);
  // Not in a space one cannot read.
  assert.equal(await status(() => act(ed, { action: "chat.channel.create", spaceId: secretSpace, name: "X" })), 403);
  // Editing: own messages only, for good, marked as edited.
  assert.equal(await message(() => act(ed, { action: "chat.edit", messageId: hello.id, text: "Fremd" })), chat.CHAT_TEXTS.notOwn);
  const edited = ((await act(vera, { action: "chat.edit", messageId: hello.id, text: "Hallo alle" })) as unknown as { message: { editedAt: number; text: string } }).message;
  assert.ok(edited.editedAt);
  assert.equal(edited.text, "Hallo alle");
  // Deleting others' messages: who manages the space (Olga), not an editor.
  const eds = await send(ed, project, "Erste Nachricht");
  assert.equal(await status(() => act(vera, { action: "chat.delete", messageId: eds.id })), 403);
  await act(olga, { action: "chat.delete", messageId: eds.id });
  const after = (await chat.channelMessages(ed, { channelId: project })).messages[0];
  assert.equal(after.deleted, true);
  assert.equal(after.text, null);
  assert.ok(await one("SELECT 1 FROM audit_log WHERE action='chat.delete.other' AND target=?", project).catch(() => true));
  // Own messages: always.
  const own = await send(vera, g.id, "Weg damit");
  await act(vera, { action: "chat.delete", messageId: own.id });
  assert.equal(await status(() => act(vera, { action: "chat.edit", messageId: own.id, text: "doch" })), 409);
  // Deleting a channel: managers only; "Projekt" goes with its messages.
  assert.equal(await status(() => act(ed, { action: "chat.channel.delete", channelId: project })), 403);
  await act(olga, { action: "chat.channel.delete", channelId: project });
  assert.equal(await one("SELECT 1 FROM chat_messages WHERE channel_id=?", project), undefined);
  // Archived: readable, no new messages.
  const old = (await act(ed, { action: "chat.channel.create", spaceId: team, name: "Alt" })).id;
  await act(ed, { action: "chat.channel.update", channelId: old, archived: true });
  assert.equal(await message(() => act(ed, { action: "chat.send", channelId: old, text: "x" })), chat.CHAT_TEXTS.archived);
  // Losing access to the space ends access to its channels.
  await run("UPDATE spaces SET visibility='private' WHERE id=?", team);
  assert.equal(await status(() => chat.channelMessages(vera, { channelId: g.id })), 404);
  await run("UPDATE spaces SET visibility='team' WHERE id=?", team);
});

test("private channels: only their members", async () => {
  const channelId = (await act(ed, { action: "chat.channel.create", spaceId: team, name: "Vertraulich", private: true })).id;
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
  const first = (await act(olga, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id] })) as unknown as { id: string; created: boolean };
  assert.equal(first.created, true);
  const again = (await act(vera, { action: "chat.dm.open", workspaceId: wid, userIds: [olga.id] })) as unknown as { id: string; created: boolean };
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
  // A group conversation; at most CHAT_DIRECT_MAX people.
  const group = (await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [olga.id, vera.id] })) as unknown as { id: string };
  assert.notEqual(group.id, first.id);
  assert.equal(await status(() => act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: Array.from({ length: chat.CHAT_DIRECT_MAX }, () => id()) })), 400);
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
  const channelId = (await act(ed, { action: "chat.channel.create", spaceId: team, name: "Seiten" })).id;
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
  const r = ((await act(olga, { action: "chat.react", messageId: target.id, emoji: "🎉" })) as unknown as { reactions: { emoji: string; count: number; mine: boolean }[] }).reactions;
  assert.deepEqual(r, [{ emoji: "👍", count: 2, mine: true }, { emoji: "🎉", count: 1, mine: true }]);
  assert.equal(await status(() => act(olga, { action: "chat.react", messageId: target.id, emoji: "nope" })), 400);
  // A repeated send with the same id stores one message.
  const messageId = id();
  const a = await send(ed, channelId, "einmal", { messageId });
  const b = await send(ed, channelId, "einmal", { messageId });
  assert.equal(a.seq, b.seq);
  assert.equal(await status(() => send(vera, channelId, "fremd", { messageId })), 409);
  // Limits.
  assert.equal(await status(() => send(ed, channelId, "x".repeat(chat.CHAT_LIMITS.text + 1))), 400);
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
  const vault = (await act(olga, { action: "space.create", workspaceId: wid, name: "Tresor" })).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  const g = await general(ed, vault);
  assert.equal(g.encrypted, true);
  assert.equal(await message(() => send(ed, g.id, "Klartext")), chat.CHAT_TEXTS.cipherNeeded);
  const cipher = JSON.stringify({ v: 1, d: Buffer.from("geheim").toString("base64") });
  await clearNotifications();
  const m = ((await act(ed, { action: "chat.send", channelId: g.id, cipher, mentions: [vera.id] })) as unknown as { message: { id: string; cipher: string; text: null } }).message;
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
  const read = await mcp({ ...ed, apiScope: "read" } as Identity, "read_chat", { channelId: g.id });
  assert.ok(!read.includes(Buffer.from("geheim").toString("base64")));
  assert.ok(read.includes("encrypted"));
});

test("search: words in conversations the person may read", async () => {
  const dm = (await act(olga, { action: "chat.dm.open", workspaceId: wid, userIds: [ed.id] })) as unknown as { id: string };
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
  const m = ((await act(olga, { action: "chat.send", channelId: g.id, text: "Der Plan", attachments: [fileId] })) as unknown as { message: { id: string; attachments: { name: string }[] } }).message;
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
  const tasks = (await act(ed, { action: "page.create", workspaceId: wid, spaceId: team, title: "Aufgaben", kind: "database", databaseKind: "tasks" })).id;
  const task = (await act(ed, { action: "chat.toTask", messageId: m.id, databaseId: tasks })) as unknown as { pageId: string; rowId: string };
  const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", task.rowId);
  assert.ok(row!.cells.includes("Angebot für @Vera schreiben"));
  const doc = await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", task.rowId);
  assert.ok(doc!.html.includes(`#chat/${g.id}/${m.id}`));
  const page = (await act(ed, { action: "chat.toPage", messageId: m.id })) as unknown as { pageId: string };
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.pageId))!.html;
  assert.ok(html.includes("Angebot für @Vera schreiben") && html.includes(`#chat/${g.id}/${m.id}`));
  const view = (await chat.threadMessages(ed, m.id)).parent;
  assert.deepEqual(view.links.map((l) => l.pageId).sort(), [tasks, page.pageId].sort());
  // Vera reads the channel but not the new page? She may (team space): both links.
  assert.equal((await chat.threadMessages(vera, m.id)).parent.links.length, 2);
});

test("retention: owners set it, the worker deletes what is older", async () => {
  assert.equal(await message(() => act(ed, { action: "chat.retention", workspaceId: wid, days: 30 })), chat.CHAT_TEXTS.retentionOwners);
  const channelId = (await act(ed, { action: "chat.channel.create", spaceId: team, name: "Kurzlebig" })).id;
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
  const dm = (await act(olga, { action: "chat.dm.open", workspaceId: wid, userIds: [ed.id] })) as unknown as { id: string };
  assert.deepEqual((await chat.readableChats(vera, wid, [g.id, secretGeneral.id, dm.id])).sort(), [g.id]);
  assert.deepEqual((await chat.readableChats(ed, wid, [g.id, secretGeneral.id, dm.id])).sort(), [g.id, dm.id].sort());
  // Another workspace's listener learns nothing.
  const other = await createWorkspace(vera.id, "Privat");
  assert.deepEqual(await chat.readableChats(vera, other, [g.id]), []);
  const live = await import("../lib/workspace-live");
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

async function mcp(user: Identity, name: string, args: Record<string, unknown>) {
  return JSON.stringify(await handleMcpMessage(user, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
}
test("MCP: read and post with the token owner's rights", async () => {
  const reader = { ...vera, apiScope: "read" } as Identity;
  const writer = { ...vera, apiScope: "write" } as Identity;
  const list = await mcp(reader, "list_chat_channels", { workspaceId: wid });
  const g = await general(vera);
  assert.ok(list.includes(g.id));
  assert.ok(!list.includes((await general(olga, secretSpace)).id));
  assert.ok((await mcp(reader, "post_chat_message", { channelId: g.id, text: "hi" })).includes("may only read"));
  assert.ok((await mcp(writer, "post_chat_message", { channelId: g.id, text: "Hallo von MCP" })).includes("\\\"ok\\\": true"));
  const read = await mcp(reader, "read_chat", { channelId: g.id, limit: 5 });
  assert.ok(read.includes("Hallo von MCP") && read.includes("contentNote"));
  assert.ok((await mcp(reader, "search_chat", { workspaceId: wid, query: "MCP" })).includes("Hallo von MCP"));
  assert.ok((await mcp({ ...gus, apiScope: "read" } as Identity, "list_chat_channels", { workspaceId: wid })).includes("isError"));
});

test("the workspace archive carries the readable channels, not direct conversations", async () => {
  const { exportArchive, readZip } = await import("../lib/archive");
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
  const { USER_REFERENCES, mergeAccounts } = await import("../lib/account-merge");
  for (const key of ["chat_messages.author_id", "chat_members.user_id", "chat_reads.user_id", "chat_reactions.user_id", "chat_channels.created_by"]) assert.equal(USER_REFERENCES[key], "move", key);
  const twin = await account("Ed Zwei");
  await run("INSERT INTO members VALUES(?,?,?)", wid, twin.id, "editor");
  const g = await general(olga);
  const byTwin = await send(twin, g.id, `Hallo <@${olga.id}>`);
  const mention = await send(olga, g.id, `Danke <@${twin.id}>`);
  // A conversation of Ed with his twin, and of the twin with Olga.
  const pair = (await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [twin.id] })) as unknown as { id: string };
  const withOlga = (await act(twin, { action: "chat.dm.open", workspaceId: wid, userIds: [olga.id] })) as unknown as { id: string };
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
  const { deleteAccount } = await import("../lib/account-deletion");
  await (await import("../lib/db")).transaction(async () => await deleteAccount(admin, leaving.id));
  for (const table of ["chat_reactions", "chat_reads", "chat_members"]) assert.equal(await one(`SELECT 1 FROM ${table} WHERE user_id=?`, leaving.id), undefined, table);
  const kept = (await chat.threadMessages(olga, hers.id)).parent;
  assert.equal(kept.text, "Tschüss");
  assert.equal(kept.author, null);
});

// People of every standing in a workspace of their own, and conversations
// that some of them read and others do not.
async function crowd(size: number) {
  const place = await createWorkspace(olga.id, "Viele");
  await act(olga, { action: "workspace.modules", workspaceId: place, turnOn: ["chat"] });
  const open = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", place))!.id;
  const closed = (await act(olga, { action: "space.create", workspaceId: place, name: "Zu", private: true })).id;
  const below = (await act(olga, { action: "space.create", workspaceId: place, name: "Darunter", parentId: closed })).id;
  const narrow = (await act(olga, { action: "space.create", workspaceId: place, name: "Eng", parentId: open, private: true })).id;
  const group = id();
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", group, place, "Gruppe");
  const people: Identity[] = [];
  for (let i = 0; i < size; i++) {
    const person = await account(`Person ${i}`);
    people.push(person);
    // Every tenth: not in the workspace at all; every ninth: a guest.
    if (i % 10 === 9) continue;
    await run("INSERT INTO members VALUES(?,?,?)", place, person.id, i % 3 ? "editor" : "viewer");
    if (i % 9 === 8) await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", place, person.id);
    if (i % 4 === 1) await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?)", group, person.id);
  }
  const grant = async (space: string, who: { user?: string; group?: string }, role: string) =>
    await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,'space',?)", space, who.user ?? null, who.group ?? null, role, place);
  await grant(closed, { group }, "viewer");
  await grant(closed, { user: people[1].id }, "editor");
  await grant(closed, { user: people[2].id }, "viewer");
  await grant(narrow, { user: people[3].id }, "editor");
  // A grant of someone who is no member: worth nothing.
  await grant(closed, { user: people[9].id }, "editor");
  const channel = async (spaceId: string, name: string, extra = {}) => (await act(olga, { action: "chat.channel.create", spaceId, name, ...extra })).id;
  const channels = {
    open: await channel(open, "Offen"),
    closed: await channel(closed, "Zu"),
    below: await channel(below, "Darunter"),
    narrow: await channel(narrow, "Eng"),
    few: await channel(open, "Wenige", { private: true, members: [people[4].id, people[5].id] }),
    direct: (await act(people[0], { action: "chat.dm.open", workspaceId: place, userIds: [people[4].id] })).id,
  };
  return { place, people, channels, all: Object.values(channels) };
}

test("many people asked at once: each the answer they get on their own", async () => {
  const { place, people, channels, all: ids } = await crowd(40);
  const alone = new Map<string, string[]>();
  for (const p of people) alone.set(p.id, (await chat.readableChats(p, place, ids)).sort());
  // The expected standings are really there.
  const reads = (i: number, name: keyof typeof channels) => alone.get(people[i].id)!.includes(channels[name]);
  assert.deepEqual([reads(0, "open"), reads(8, "open"), reads(9, "open")], [true, false, false], "member, guest, stranger");
  assert.deepEqual([reads(0, "closed"), reads(1, "closed"), reads(5, "closed"), reads(9, "closed")], [false, true, true, false], "none, granted, by group, stranger");
  assert.deepEqual([reads(5, "below"), reads(0, "below"), reads(3, "narrow"), reads(4, "narrow")], [true, false, true, false]);
  assert.deepEqual([reads(4, "few"), reads(5, "few"), reads(6, "few"), reads(0, "direct"), reads(6, "direct")], [true, true, false, true, false]);
  await withReadMemo(async () => {
    await chat.primeReadableChats(
      place,
      people.map((p) => p.id),
      ids,
    );
    for (const p of people) assert.deepEqual((await chat.readableChats(p, place, ids)).sort(), alone.get(p.id), p.name);
    // A right taken away counts at once.
    await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", place, people[1].id);
    assert.deepEqual(await chat.readableChats(people[1], place, ids), []);
  });
  const mayRead = async (name: keyof typeof channels) => (await chat.readers((await one<import("../lib/chat").ChatChannel>("SELECT * FROM chat_channels WHERE id=?", channels[name]))!)).filter((p) => p !== olga.id).sort();
  for (const name of Object.keys(channels) as (keyof typeof channels)[])
    assert.deepEqual(await mayRead(name), people.filter((p, i) => i !== 1 && alone.get(p.id)!.includes(channels[name])).map((p) => p.id).sort(), name);
  assert.equal((await chat.readers((await one<import("../lib/chat").ChatChannel>("SELECT * FROM chat_channels WHERE id=?", channels.open))!, 5)).length, 5, "at most as many as asked for");
});

test("a message to many: who hears of it, asked with a handful of statements", async (t) => {
  const { place, people, channels } = await crowd(40);
  const told = async (list: Identity[]) => {
    const out: Record<string, string> = {};
    for (const p of list) for (const n of await notificationsOf(p)) out[p.name] = `${out[p.name] ? `${out[p.name]},` : ""}${n.subtype}${n.push_only ? ":push" : ""}`;
    return out;
  };
  await clearNotifications();
  // Muted, muted for now, left, and a mention that reaches who left.
  await act(people[0], { action: "chat.notify", channelId: channels.open, level: "muted" });
  await act(people[1], { action: "chat.notify", channelId: channels.open, mutedUntil: Date.now() + 60_000 });
  for (const i of [2, 3]) {
    await act(people[i], { action: "chat.read", channelId: channels.open, seq: 0 });
    await run("INSERT INTO chat_reads(channel_id,user_id,read_seq,updated_at,left_at) VALUES(?,?,0,?,?) ON CONFLICT(channel_id,user_id) DO UPDATE SET left_at=excluded.left_at", channels.open, people[i].id, Date.now(), Date.now());
  }
  const before = statements();
  await send(olga, channels.open, `<!channel> Bitte lesen, besonders <@${people[3].id}> und <@${people[9].id}>`);
  const used = statements() - before;
  const expected = Object.fromEntries(people.filter((_, i) => ![0, 1, 2].includes(i) && i % 10 !== 9 && i % 9 !== 8).map((p) => [p.name, "chat_mention"]));
  assert.deepEqual(await told(people), expected);
  if (!process.env.DATABASE_URL) {
    const each = Object.keys(expected).length;
    assert.ok(used < each + 60, `${used} statements for ${each} people`);
  } else t.diagnostic("the statements are counted on SQLite");
  // "All messages": push only, unless the person wants them in the inbox too.
  await clearNotifications();
  for (const i of [3, 4, 5, 6]) await act(people[i], { action: "chat.notify", channelId: channels.open, level: "all" });
  await run("INSERT INTO notification_prefs(user_id,kind,inbox,push,email) VALUES(?,'chat',1,1,0)", people[4].id);
  await run("INSERT INTO notification_prefs(user_id,kind,inbox,push,email) VALUES(?,'chat',0,0,0)", people[5].id);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", place, people[6].id);
  await send(olga, channels.open, "Für alle, die alles wollen");
  assert.deepEqual(await told(people), { "Person 4": "chat_message" }, "left, in the inbox, switched off, no longer here");
  await run("UPDATE chat_reads SET left_at=NULL WHERE user_id=?", people[3].id);
  await clearNotifications();
  const parent = await send(people[7], channels.open, "Frage");
  await clearNotifications();
  await send(olga, channels.open, "Antwort", { threadId: parent.id });
  assert.deepEqual(await told(people), { "Person 3": "chat_message:push", "Person 4": "chat_message", "Person 7": "chat_message:push" });
});

test("someone writes: asked once for the round, not for every tab", async (t) => {
  const { place, people, channels } = await crowd(40);
  const heard = new Map<string, string[]>();
  const stops = people.flatMap((p) =>
    // Two browsers each.
    [1, 2].map(() => live.watchWorkspace(p, place, (event) => void (event.includes('"typing"') && heard.set(p.id, [...(heard.get(p.id) ?? []), JSON.parse(event.slice(6)).chat])))),
  );
  // An API token of someone who reads it, and a workspace it is not about.
  let token = 0,
    elsewhere = 0;
  stops.push(live.watchWorkspace({ ...people[0], apiScope: "read" } as Identity, place, (event) => void (event.includes('"typing"') && token++)));
  stops.push(live.watchWorkspace(ed, wid, (event) => void (event.includes('"typing"') && elsewhere++)));
  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 5));
      await live.tick();
    }
  };
  await settle();
  const before = statements();
  live.typingChanged([
    { chat: channels.open, thread: null, user: olga.id, at: Date.now() },
    { chat: channels.closed, thread: null, user: olga.id, at: Date.now() },
  ]);
  await settle();
  const used = statements() - before;
  for (const stop of stops) stop();
  for (const p of people) {
    const may = (await chat.readableChats(p, place, [channels.open, channels.closed])).sort();
    assert.deepEqual((heard.get(p.id) ?? []).sort(), [...may, ...may].sort(), p.name);
  }
  assert.deepEqual([token, elsewhere], [1, 0]);
  if (!process.env.DATABASE_URL) assert.ok(used < 60, `${used} statements for ${stops.length} streams`);
  else t.diagnostic("the statements are counted on SQLite");
});

test("the list of conversations says of each what it says alone, in as few statements for many as for some", async () => {
  const { place, people, channels } = await crowd(12);
  await act(olga, { action: "chat.channel.admins", channelId: channels.open, add: [people[4].id] });
  await send(olga, channels.open, "eins");
  await send(olga, channels.open, `<@${people[4].id}> zwei`);
  await send(people[1], channels.open, "drei");
  await send(olga, channels.few, "<!channel> vier");
  const top = await send(people[0], channels.direct, "fünf");
  await send(people[0], channels.direct, "eine Antwort im Thread zählt nicht", { threadId: top.id });
  await act(people[4], { action: "chat.read", channelId: channels.open, seq: 1 });
  await act(people[5], { action: "chat.notify", channelId: channels.few, level: "all" });
  const alone = async (p: Identity, list: { id: string }[]) => await Promise.all(list.map(async (c) => await chat.channelInfo(p, c.id)));
  for (const p of [olga, ...people.filter((_, i) => i % 10 !== 9 && i % 9 !== 8)]) {
    const list = await chat.listChannels(p, place);
    assert.deepEqual(list.channels, await alone(p, list.channels), p.name);
    assert.deepEqual(list.direct, await alone(p, list.direct), p.name);
    assert.deepEqual([...list.channels, ...list.direct].map((c) => c.id).filter((c) => Object.values(channels).includes(c)).sort(), (await chat.readableChats(p, place, Object.values(channels))).sort(), p.name);
  }
  const seen = (await chat.listChannels(people[4], place)).channels.find((c) => c.id === channels.open)!;
  assert.deepEqual([seen.unread, seen.mentions, seen.readSeq], [2, 1, 1]);
  assert.deepEqual((await chat.listChannels(people[4], place)).direct.map((c) => [c.unread, c.lastSeq]), [[1, 2]]);
  // Twenty more conversations: not one statement more, and nothing written.
  const before = (await statementsOf(() => chat.listChannels(olga, place))).statements;
  for (let i = 0; i < 20; i++) await send(people[1], (await act(olga, { action: "chat.channel.create", spaceId: (await chat.channelInfo(olga, channels.open)).spaceId, name: `Mehr ${i}` })).id, "neu");
  const after = (await statementsOf(() => chat.listChannels(olga, place))).statements;
  assert.equal(after.length, before.length);
  assert.ok(!after.some((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s)));
});

test("conversations asked for by id come alone, with the place of all one may read", async () => {
  const { place, people, channels } = await crowd(12);
  await send(olga, channels.open, "eins");
  const whole = await chat.listChannels(people[4], place);
  const some = await chat.listChannels(people[4], place, [channels.open, channels.narrow, id()]);
  // The narrow space is closed to them: neither the conversation nor its place.
  assert.deepEqual(some.channels, whole.channels.filter((c) => c.id === channels.open));
  assert.deepEqual(some.direct, []);
  assert.deepEqual(some.order, [...whole.channels, ...whole.direct].map((c) => [c.id, c.lastSeq, c.readSeq]));
  assert.ok(!("order" in whole));
  // Out of the private channel: its place goes as well.
  await run("DELETE FROM chat_members WHERE channel_id=? AND user_id=?", channels.few, people[4].id);
  assert.ok(!(await chat.listChannels(people[4], place, [channels.open])).order!.some(([c]) => c === channels.few));
});

test("every new message has its English", () => {
  for (const text of Object.values(chat.CHAT_TEXTS)) assert.notEqual(localizedMessage(text, "en"), text, text);
  for (const body of ["Olga hat dir eine Nachricht geschrieben", "Olga hat in einem Thread geantwortet", "Olga hat in „#Projekt“ geschrieben", "Olga hat dich im Chat erwähnt"])
    assert.notEqual(localizedMessage(body, "en"), body, body);
});
