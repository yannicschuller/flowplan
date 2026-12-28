// A channel's settings (#951, schema 185, modules/chat/chat-rules.ts,
// modules/chat/chat-settings.ts): name, icon, description, the linked page (only for
// who may read it), channel admins, public/private, join and leave, the
// rules – who posts, @channel, who starts calls, threads only, slow mode –,
// a snooze, the channel's retention within the workspace's, the export of
// the history and "Allgemein" that keeps its name and stays public.
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isZodRejection, rejectionMessage, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-settings-"));
const { all, id, one, run, tableColumns } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const chat = { ...(await import("../modules/chat/chat")), ...(await import("../modules/chat/chat-access")), ...(await import("../modules/chat/chat-messages")) };
const rules = await import("../modules/chat/chat-rules");
const settings = await import("../modules/chat/chat-settings");
const store = await import("../modules/calls/store");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(as: Identity, input: Input) => await api.command(as, input);
const failure = async <T>(fn: () => T) => {
  try {
    await fn();
    return { status: 200, message: "" };
  } catch (e) {
    return { status: rejectionStatus(e) ?? (isZodRejection(e) ? 400 : 500), message: rejectionMessage(e) };
  }
};
const status = async <T>(fn: () => T) => (await failure(fn)).status;
const message = async <T>(fn: () => T) => (await failure(fn)).message;

const olga = await account("Olga"),
  ed = await account("Ed"),
  vera = await account("Vera"),
  ines = await account("Ines"),
  out = await account("Outsider");
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, ines.id, "viewer");
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat", "calls"] });
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
const secretSpace = createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Geheim", private: true })).id;
const secretPage = createdResult(await act(olga, { action: "page.create", workspaceId: wid, spaceId: secretSpace, title: "Übernahmepläne" })).id;
const openPage = createdResult(await act(olga, { action: "page.create", workspaceId: wid, spaceId: team, title: "Handbuch" })).id;
const info = (as: Identity, channelId: string) => chat.channelInfo(as, channelId);
const sentMessage = z.object({ message: z.object({ id: z.string(), seq: z.number() }) });
const send = async (as: Identity, channelId: string, text: string, extra: { threadId?: string; alsoChannel?: boolean } = {}) =>
  sentMessage.parse(await act(as, { action: "chat.send", channelId, text, ...extra })).message;
const update = <Changes extends object>(as: Identity, channelId: string, input: Changes) => act(as, { action: "chat.channel.update", channelId, ...input });
// A fresh channel of the team space, made by Olga (a channel admin as
// who manages the space and as its creator).
const fresh = async (name: string, by: Identity = olga) => createdResult(await act(by, { action: "chat.channel.create", spaceId: team, name })).id;
const notified = async (user: Identity, channelId: string) => (await all<{ link: string }>("SELECT link FROM notifications WHERE user_id=? AND link LIKE ?", user.id, `#chat/${channelId}/%`)).length;
const generalOf = async () => (await chat.listChannels(olga, wid)).channels.find((c) => c.general && c.spaceId === team)!;

test("schema 185: a channel's settings, channel admins, snooze and leaving", async () => {
  const channels = await tableColumns("chat_channels");
  for (const column of ["icon", "description", "linked_page_id", "post_rule", "mention_rule", "call_rule", "threads_only", "slow_mode", "retention_days"]) assert.ok(channels.includes(column), column);
  const reads = await tableColumns("chat_reads");
  assert.ok(reads.includes("muted_until") && reads.includes("left_at"));
  assert.deepEqual(await tableColumns("chat_admins"), ["channel_id", "user_id", "added_by", "added_at"]);
  const { USER_REFERENCES } = await import("../modules/auth/account-merge");
  assert.equal(USER_REFERENCES["chat_admins.user_id"], "move");
});

test("the rules, pure: posting, replies, @channel, calls, slow mode, retention, snooze", () => {
  const open = rules.channelRules({});
  assert.deepEqual(open, { post: "all", mention: "all", call: "all", threadsOnly: false, slowMode: null, retentionDays: null, voice: false });
  const viewer = { base: true, editor: false, admin: false },
    editor = { base: true, editor: true, admin: false },
    admin = { base: true, editor: false, admin: true },
    reader = { base: false, editor: false, admin: true };
  const announce = rules.channelRules({ post_rule: "admins" });
  assert.equal(rules.mayPostTop(announce, viewer), false);
  assert.equal(rules.mayPostTop(announce, editor), false);
  assert.equal(rules.mayPostTop(announce, admin), true);
  assert.equal(rules.mayReply(announce, viewer), false);
  assert.equal(rules.mayPostTop(announce, reader), false, "a read-only reader posts nowhere");
  const editors = rules.channelRules({ post_rule: "editors" });
  assert.equal(rules.mayPostTop(editors, viewer), false);
  assert.equal(rules.mayPostTop(editors, editor), true);
  assert.equal(rules.mayPostTop(editors, admin), true);
  const threads = rules.channelRules({ post_rule: "admins", threads_only: 1 });
  assert.equal(rules.mayPostTop(threads, viewer), false);
  assert.equal(rules.mayReply(threads, viewer), true);
  assert.equal(rules.mayAlsoChannel(threads, admin), false);
  assert.equal(rules.mayAlsoChannel(open, viewer), true);
  assert.equal(rules.mayMentionChannel(rules.channelRules({ mention_rule: "admins" }), editor), false);
  assert.equal(rules.mayMentionChannel(rules.channelRules({ mention_rule: "admins" }), admin), true);
  assert.equal(rules.mayStartCall(rules.channelRules({ call_rule: "none" }), admin), false);
  assert.equal(rules.mayStartCall(rules.channelRules({ call_rule: "editors" }), viewer), false);
  assert.equal(rules.mayStartCall(rules.channelRules({ call_rule: "editors" }), editor), true);
  assert.equal(rules.mayStartCall(open, viewer), true);
  const slow = rules.channelRules({ slow_mode: 30 });
  assert.equal(rules.slowWait(slow, viewer, 1_000_000, 1_010_000), 20);
  assert.equal(rules.slowWait(slow, viewer, 1_000_000, 1_030_000), 0);
  assert.equal(rules.slowWait(slow, admin, 1_000_000, 1_001_000), 0, "channel admins are exempt");
  assert.equal(rules.slowWait(slow, viewer, null, 5), 0);
  assert.equal(rules.retentionAllowed(30, 30), true);
  assert.equal(rules.retentionAllowed(31, 30), false);
  assert.equal(rules.retentionAllowed(365, null), true);
  assert.equal(rules.retentionAllowed(null, 30), true);
  assert.equal(rules.retentionAllowed(0, null), false);
  assert.equal(rules.effectiveRetention(30, 7), 7);
  assert.equal(rules.effectiveRetention(7, 30), 7, "a shorter workspace retention later wins");
  assert.equal(rules.effectiveRetention(null, 7), 7);
  assert.equal(rules.effectiveRetention(null, null), null);
  const evening = new Date(2026, 11, 7, 22, 30);
  const morning = new Date(rules.snoozeEnd("morning", evening));
  assert.deepEqual([morning.getDate(), morning.getHours(), morning.getMinutes()], [8, 8, 0]);
  assert.equal(rules.snoozeEnd("hour", evening) - evening.getTime(), 3_600_000);
});

test("\"Allgemein\" keeps its name, stays public and nobody leaves it", async () => {
  const g = await generalOf();
  assert.equal(await message(() => update(olga, g.id, { name: "Neu" })), chat.CHAT_TEXTS.general);
  assert.equal(await message(() => update(olga, g.id, { private: true })), chat.CHAT_TEXTS.generalPublic);
  assert.equal(await message(() => act(vera, { action: "chat.channel.leave", channelId: g.id })), chat.CHAT_TEXTS.generalPublic);
  // Its topic, description and icon may change.
  await update(olga, g.id, { topic: "Für alle", description: "Hier steht, was alle wissen sollten.", icon: "📣" });
  const after = await info(vera, g.id);
  assert.deepEqual([after.topic, after.description, after.icon], ["Für alle", "Hier steht, was alle wissen sollten.", "📣"]);
  assert.equal(await status(() => update(olga, g.id, { icon: "kein emoji" })), 400);
});

test("name, icon, description: who manages the channel; the rules: channel admins only", async () => {
  const c = await fresh("projekt");
  // Ed edits the space: renames, but is no channel admin.
  await update(ed, c, { name: "projekt-alpha", description: "Alles zu Alpha" });
  assert.equal((await info(vera, c)).name, "projekt-alpha");
  assert.equal(await message(() => update(ed, c, { postRule: "admins" })), chat.CHAT_TEXTS.channelAdmins);
  assert.equal(await message(() => update(vera, c, { name: "x" })), chat.CHAT_TEXTS.noManage);
  assert.equal((await info(ed, c)).mayAdmin, false);
  assert.equal((await info(olga, c)).mayAdmin, true);
  // Ed's own channel: he is its admin as its creator.
  const mine = await fresh("eds-kanal", ed);
  await update(ed, mine, { slowMode: 30 });
  assert.equal((await info(ed, mine)).rules.slowMode, 30);
  // Promoted: Vera becomes a channel admin of Olga's channel.
  assert.equal(await message(() => act(ed, { action: "chat.channel.admins", channelId: c, add: [vera.id] })), chat.CHAT_TEXTS.channelAdmins);
  assert.equal(await message(() => act(olga, { action: "chat.channel.admins", channelId: c, add: [out.id] })), chat.CHAT_TEXTS.adminTarget);
  const people = z.object({ people: z.array(z.object({ name: z.string(), admin: z.string().nullable() })) }).parse(await act(olga, { action: "chat.channel.admins", channelId: c, add: [vera.id] }));
  const reasons = Object.fromEntries(people.people.map((p) => [p.name, p.admin]));
  assert.equal(reasons.Olga, "space");
  assert.equal(reasons.Vera, "promoted");
  assert.equal(reasons.Ed, null);
  assert.equal((await info(vera, c)).mayAdmin, true);
  await update(vera, c, { threadsOnly: true });
  await act(olga, { action: "chat.channel.admins", channelId: c, remove: [vera.id] });
  assert.equal((await info(vera, c)).mayAdmin, false);
  // Strangers see nothing.
  assert.equal(await status(() => settings.channelPeople(out, c)), 404);
});

test("who may post: everyone, editors only, channel admins only – enforced on chat.send", async () => {
  const c = await fresh("ankuendigungen");
  await update(olga, c, { postRule: "admins" });
  const v = await info(vera, c);
  assert.deepEqual([v.mayPost, v.mayPostTop, v.mayReply], [true, false, false]);
  assert.equal(await message(() => send(vera, c, "Hallo")), chat.CHAT_TEXTS.postAdmins);
  assert.equal(await message(() => send(ed, c, "Hallo")), chat.CHAT_TEXTS.postAdmins);
  const news = await send(olga, c, "Neuigkeiten");
  assert.equal(await message(() => send(vera, c, "Danke", { threadId: news.id })), chat.CHAT_TEXTS.postAdmins);
  // Reactions stay open to everyone who may write at all.
  await act(vera, { action: "chat.react", messageId: news.id, emoji: "👍" });
  // Editors only.
  await update(olga, c, { postRule: "editors" });
  assert.equal(await message(() => send(vera, c, "Hallo")), chat.CHAT_TEXTS.postEditors);
  await send(ed, c, "Ich darf");
  // MCP posts through chat.send: the same rule.
  assert.equal(await message(() => api.command(vera, { action: "chat.send", channelId: c, text: "per MCP" })), chat.CHAT_TEXTS.postEditors);
  // Messages sent later: refused when scheduled, too.
  assert.equal(await message(() => act(vera, { action: "chat.schedule", channelId: c, text: "später", sendAt: Date.now() + 120_000 })), chat.CHAT_TEXTS.postEditors);
});

test("threads only: replies for everyone who writes there, never also to the channel", async () => {
  const c = await fresh("fragen");
  await update(olga, c, { postRule: "admins", threadsOnly: true });
  const v = await info(vera, c);
  assert.deepEqual([v.mayPostTop, v.mayReply, v.mayAlsoChannel], [false, true, false]);
  assert.equal(await message(() => send(vera, c, "Frage")), chat.CHAT_TEXTS.threadsOnly);
  const topic = await send(olga, c, "Fragen zur Reise hier");
  await send(vera, c, "Wann geht es los?", { threadId: topic.id });
  assert.equal(await message(() => send(vera, c, "Auch in den Kanal", { threadId: topic.id, alsoChannel: true })), chat.CHAT_TEXTS.threadsOnlyAlso);
  assert.equal(await message(() => send(olga, c, "Auch in den Kanal", { threadId: topic.id, alsoChannel: true })), chat.CHAT_TEXTS.threadsOnlyAlso);
  // With "everyone" everybody starts threads; replies still stay in them.
  await update(olga, c, { postRule: "all" });
  await send(vera, c, "Neue Frage");
});

test("@channel: everyone or channel admins only – on sending, editing and scheduling", async () => {
  const c = await fresh("team");
  await info(vera, c);
  await update(olga, c, { mentionRule: "admins" });
  assert.equal((await info(ed, c)).mayMentionChannel, false);
  assert.equal(await message(() => send(ed, c, "<!channel> Achtung")), chat.CHAT_TEXTS.channelMention);
  const plain = await send(ed, c, "Achtung");
  assert.equal(await message(() => act(ed, { action: "chat.edit", messageId: plain.id, text: "<!channel> Achtung" })), chat.CHAT_TEXTS.channelMention);
  assert.equal(await message(() => act(ed, { action: "chat.schedule", channelId: c, text: "<!channel> später", sendAt: Date.now() + 120_000 })), chat.CHAT_TEXTS.channelMention);
  await send(olga, c, "<!channel> Treffen um 10");
  assert.ok((await notified(vera, c)) >= 1);
});

test("who starts calls: everyone, editors, nobody – joining a running one stays open", async () => {
  const c = await fresh("calls");
  await update(olga, c, { callRule: "none" });
  assert.equal((await info(olga, c)).mayCall, false);
  assert.equal(await message(() => store.joinCall(olga, { kind: "channel", id: c }, id())), chat.CHAT_TEXTS.noCall);
  await update(olga, c, { callRule: "editors" });
  assert.equal((await info(vera, c)).mayCall, false);
  assert.equal(await message(() => store.joinCall(vera, { kind: "channel", id: c }, id())), chat.CHAT_TEXTS.noCall);
  const { call } = await store.joinCall(ed, { kind: "channel", id: c }, id());
  assert.ok(call);
  // Running: Vera joins it.
  const joined = await store.joinCall(vera, { kind: "channel", id: c }, id());
  assert.equal(joined.call.id, call.id);
  assert.equal(localizedMessage(chat.CHAT_TEXTS.noCall, "en"), "You may not start a call in this conversation.");
});

test("slow mode: one message per person in so many seconds, channel admins exempt", async () => {
  const c = await fresh("langsam");
  await update(olga, c, { slowMode: 60 });
  await send(vera, c, "eins");
  const refused = await failure(() => send(vera, c, "zwei"));
  assert.equal(refused.status, 429);
  assert.match(refused.message, /^Langsamer Modus: Du kannst in (\d+) Sekunden wieder schreiben\.$/);
  assert.match(localizedMessage(refused.message, "en"), /^Slow mode: you can write again in \d+ seconds\.$/);
  // Replies count too; edits do not.
  const first = (await one<{ id: string }>("SELECT id FROM chat_messages WHERE channel_id=? AND author_id=?", c, vera.id))!;
  assert.equal(await status(() => send(vera, c, "drei", { threadId: first.id })), 429);
  await act(vera, { action: "chat.edit", messageId: first.id, text: "eins!" });
  // Olga is a channel admin: never slowed down.
  await send(olga, c, "a");
  await send(olga, c, "b");
  // A minute later Vera writes again.
  await run("UPDATE chat_messages SET created_at=created_at-61000 WHERE channel_id=? AND author_id=?", c, vera.id);
  await send(vera, c, "zwei");
  assert.equal(await status(() => update(olga, c, { slowMode: 1 })), 400);
});

test("retention: a channel keeps messages at most as long as the workspace", async () => {
  const c = await fresh("kurz");
  await act(olga, { action: "chat.retention", workspaceId: wid, days: 30 });
  assert.equal(await message(() => update(olga, c, { retentionDays: 60 })), chat.CHAT_TEXTS.retentionLonger);
  assert.equal(await message(() => update(ed, c, { retentionDays: 7 })), chat.CHAT_TEXTS.channelAdmins);
  await update(olga, c, { retentionDays: 7 });
  assert.equal((await info(vera, c)).rules.retentionDays, 7);
  const old = await send(vera, c, "alt");
  const recent = await send(vera, c, "neu");
  const g = await generalOf();
  const elsewhere = await send(vera, g.id, "im Allgemeinen");
  await run("UPDATE chat_messages SET created_at=? WHERE id IN (?,?)", Date.now() - 10 * 86_400_000, old.id, elsewhere.id);
  assert.ok((await chat.pruneChatMessages()) >= 1);
  assert.equal(await one("SELECT 1 FROM chat_messages WHERE id=?", old.id), undefined);
  assert.ok(await one("SELECT 1 FROM chat_messages WHERE id=?", recent.id));
  assert.ok(await one("SELECT 1 FROM chat_messages WHERE id=?", elsewhere.id), "the workspace keeps 30 days");
  // Without the workspace's retention the channel's own still holds.
  await act(olga, { action: "chat.retention", workspaceId: wid, days: null });
  await update(olga, c, { retentionDays: 3650 });
  await update(olga, c, { retentionDays: null });
  assert.equal((await info(olga, c)).rules.retentionDays, null);
});

test("the linked page: shown only to who may read it, set only to a readable page", async () => {
  const c = await fresh("verknuepft");
  await update(olga, c, { linkedPageId: secretPage });
  assert.equal((await info(olga, c)).linkedPage?.title, "Übernahmepläne");
  assert.equal((await info(vera, c)).linkedPage, null, "Vera may not read Olga's private space");
  assert.equal(await message(() => update(ed, c, { linkedPageId: secretPage })), chat.CHAT_TEXTS.linkedPage);
  await update(ed, c, { linkedPageId: openPage });
  assert.deepEqual((await info(vera, c)).linkedPage, { id: openPage, title: "Handbuch", icon: "file", kind: "document" });
  // Gone with the page.
  await act(olga, { action: "page.delete", pageId: openPage });
  assert.equal((await info(vera, c)).linkedPage, null);
  await update(ed, c, { linkedPageId: null });
});

test("public and private, join and leave", async () => {
  const c = await fresh("lounge");
  await info(vera, c);
  await act(vera, { action: "chat.read", channelId: c });
  await act(ines, { action: "chat.channel.leave", channelId: c });
  assert.equal((await info(ines, c)).joined, false);
  // Left: no @channel, but a personal mention.
  await send(olga, c, "<!channel> Kuchen");
  assert.equal(await notified(ines, c), 0);
  await send(olga, c, `<@${ines.id}> für dich`);
  assert.equal(await notified(ines, c), 1);
  const people = (await settings.channelPeople(olga, c)).people.map((p) => p.name);
  assert.ok(!people.includes("Ines") && people.includes("Vera"));
  await act(ines, { action: "chat.channel.join", channelId: c });
  assert.equal((await info(ines, c)).joined, true);
  // Private: who opened it (Vera, Ines) and Olga stay, Ed never opened it.
  await act(ines, { action: "chat.channel.leave", channelId: c });
  assert.equal(await message(() => update(ed, c, { private: true })), chat.CHAT_TEXTS.channelAdmins);
  await update(olga, c, { private: true });
  assert.equal((await info(vera, c)).private, true);
  assert.equal(await status(() => info(ed, c)), 404);
  assert.equal(await status(() => info(ines, c)), 404, "Ines had left it");
  await update(olga, c, { private: false });
  assert.equal((await info(ed, c)).private, false);
});

test("my notifications: level and snooze", async () => {
  const c = await fresh("laut");
  await act(vera, { action: "chat.notify", channelId: c, level: "all" });
  await send(olga, c, "eins");
  assert.equal(await notified(vera, c), 1);
  const until = Date.now() + 3_600_000;
  const snoozed = z.object({ notify: z.string(), mutedUntil: z.number() }).parse(await act(vera, { action: "chat.notify", channelId: c, mutedUntil: until }));
  assert.deepEqual([snoozed.notify, snoozed.mutedUntil], ["all", until]);
  await send(olga, c, "zwei");
  assert.equal(await notified(vera, c), 1, "snoozed");
  assert.equal((await info(vera, c)).mutedUntil, until);
  assert.equal(await message(() => act(vera, { action: "chat.notify", channelId: c, mutedUntil: Date.now() + 9 * 86_400_000 })), chat.CHAT_TEXTS.snooze);
  await act(vera, { action: "chat.notify", channelId: c, mutedUntil: null });
  await send(olga, c, "drei");
  assert.equal(await notified(vera, c), 2);
});

test("export: Markdown and JSON for whoever reads it, never of encrypted spaces", async () => {
  const c = await fresh("export");
  const first = await send(olga, c, `Hallo <@${vera.id}>, siehe <#page:${secretPage}>`);
  await send(vera, c, "Antwort", { threadId: first.id });
  const gone = await send(vera, c, "weg");
  await act(vera, { action: "chat.delete", messageId: gone.id });
  const md = await settings.exportChannel(vera, c, "md", Date.UTC(2026, 11, 7));
  assert.equal(md.fileName, "export-2026-12-07.md");
  assert.ok(md.body.startsWith("# #export\n"));
  assert.ok(md.body.includes("Hallo @Vera"));
  assert.ok(!md.body.includes("Übernahmepläne"), "a page Vera may not read keeps its title");
  assert.ok(md.body.includes("> Antwort"));
  assert.ok(!md.body.includes("weg"));
  const exported = z.object({ format: z.string(), messages: z.array(z.object({ text: z.string() })) });
  const json = exported.parse(JSON.parse((await settings.exportChannel(olga, c, "json")).body));
  assert.equal(json.format, "flowplan-chat-export-1");
  assert.equal(json.messages.length, 2);
  assert.ok(json.messages[0].text.includes("Übernahmepläne"), "Olga may read it");
  assert.equal(await status(() => settings.exportChannel(out, c, "md")), 404);
  // Encrypted spaces: the server cannot read them.
  const vault = createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Tresor" })).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  const vaultGeneral = (await chat.listChannels(olga, wid)).channels.find((x) => x.general && x.spaceId === vault)!;
  assert.equal(await message(() => settings.exportChannel(olga, vaultGeneral.id, "md")), chat.CHAT_TEXTS.exportEncrypted);
  assert.equal(await message(() => update(olga, vaultGeneral.id, { description: "lesbar" })), chat.CHAT_TEXTS.encryptedDetails);
  assert.equal(settings.exportFileName("Projekt Älpha!", "json", Date.UTC(2026, 0, 2)), "projekt-alpha-2026-01-02.json");
});

test("every new message has its English", () => {
  for (const key of ["postAdmins", "postEditors", "threadsOnly", "threadsOnlyAlso", "channelMention", "noCall", "channelAdmins", "adminTarget", "retentionLonger", "linkedPage", "generalPublic", "encryptedDetails", "exportEncrypted", "snooze"] as const) {
    const text = chat.CHAT_TEXTS[key];
    assert.notEqual(localizedMessage(text, "en"), text, text);
  }
});

test("taken out of a private channel, an admin of it is none when they come back", async () => {
  const channel = createdResult(await act(olga, { action: "chat.channel.create", spaceId: team, name: "leitung-klein", private: true, members: [ed.id] })).id;
  const admins = async () => (await all<{ user_id: string }>("SELECT user_id FROM chat_admins WHERE channel_id=?", channel)).map((r) => r.user_id);
  await act(olga, { action: "chat.channel.admins", channelId: channel, add: [ed.id] });
  assert.ok((await admins()).includes(ed.id));
  await act(olga, { action: "chat.channel.members", channelId: channel, remove: [ed.id] });
  await act(olga, { action: "chat.channel.members", channelId: channel, add: [ed.id] });
  assert.ok(!(await admins()).includes(ed.id));
});
