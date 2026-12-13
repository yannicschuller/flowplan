// The chat's extras (#951, schema 171, modules/chat/chat-extras.ts): pinned messages,
// messages sent later (as their writer, with the rights of then), "Später
// erinnern", read receipts in direct conversations (each person switches
// them off for both ways), and encrypted channel names with notifications
// that only say "Neue Nachricht".
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isZodRejection, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-extras-"));
const { all, id, one, run, SCHEMA_VERSION, tableColumns } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const chat = { ...(await import("../modules/chat/chat")), ...(await import("../modules/chat/chat-access")), ...(await import("../modules/chat/chat-messages")) };
const extras = await import("../modules/chat/chat-extras");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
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
const olga = await account("Olga"),
  ed = await account("Ed"),
  vera = await account("Vera");
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
const general = async (as: Identity, spaceId = team) => (await chat.listChannels(as, wid)).channels.find((c) => c.general && c.spaceId === spaceId)!;
const pins = z.object({ pinned: z.array(z.string()) });
const sentMessage = z.object({ message: z.object({ id: z.string(), seq: z.number() }) });
const send = async (as: Identity, channelId: string, text: string) =>
  sentMessage.parse(await act(as, { action: "chat.send", channelId, text })).message;

test("schema 171: the chat's extras", async () => {
  assert.ok(SCHEMA_VERSION >= 171);
  for (const table of ["chat_scheduled", "chat_reminders"]) assert.ok(await one(`SELECT 1 FROM ${table} WHERE 1=0 UNION SELECT 1`), table);
  assert.ok((await tableColumns("chat_channels")).includes("name_cipher"));
  assert.ok((await tableColumns("chat_messages")).includes("pinned_at"));
  assert.ok((await tableColumns("users")).includes("chat_receipts"));
});

test("pins: who may post pins, the list comes with the messages", async () => {
  const g = await general(ed);
  const m = await send(ed, g.id, "Bitte lesen");
  assert.deepEqual(pins.parse(await act(vera, { action: "chat.pin", messageId: m.id })).pinned, [m.id]);
  assert.deepEqual((await chat.channelMessages(olga, { channelId: g.id })).pinned, [m.id]);
  assert.deepEqual(pins.parse(await act(ed, { action: "chat.pin", messageId: m.id, on: false })).pinned, []);
});

test("messages sent later go as their writer, once, and lapse without the right", async () => {
  const g = await general(ed);
  const now = Date.now();
  assert.equal(await status(() => act(ed, { action: "chat.schedule", channelId: g.id, text: "zu früh", sendAt: now })), 400);
  const planned = createdResult(await act(ed, { action: "chat.schedule", channelId: g.id, text: "Guten Morgen <@" + vera.id + ">", sendAt: now + 120_000 }));
  const later = createdResult(await act(vera, { action: "chat.schedule", channelId: g.id, text: "Nie", sendAt: now + 120_000 }));
  assert.equal((await extras.scheduledMessages(ed, g.id)).scheduled.length, 1);
  // Vera loses the space before it is due.
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, vera.id);
  assert.equal(await extras.sendScheduledMessages(now + 60_000), 0);
  assert.equal(await extras.sendScheduledMessages(now + 130_000), 1);
  assert.equal(await extras.sendScheduledMessages(now + 140_000), 0);
  const last = (await chat.channelMessages(ed, { channelId: g.id })).messages.at(-1)!;
  assert.equal(last.id, planned.id);
  assert.equal(last.author?.id, ed.id);
  assert.ok(!(await one("SELECT 1 FROM chat_messages WHERE id=?", later.id)));
  await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
  // Cancelling: only one's own.
  const again = createdResult(await act(ed, { action: "chat.schedule", channelId: g.id, text: "x", sendAt: now + 600_000 }));
  assert.equal(await status(() => act(olga, { action: "chat.schedule.cancel", id: again.id })), 404);
  assert.equal(z.object({ ok: z.boolean() }).parse(await act(ed, { action: "chat.schedule.cancel", id: again.id })).ok, true);
});

test("a message sent later whose file can no longer be attached lapses whole, not without the file", async () => {
  const g = await general(ed);
  const now = Date.now();
  const page = createdResult(await act(ed, { action: "page.create", workspaceId: wid, spaceId: team, title: "Unterlagen" })).id;
  const fileId = id();
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fileId, page, "plan.pdf", "application/pdf", 3, ed.id);
  const planned = createdResult(await act(ed, { action: "chat.schedule", channelId: g.id, text: "Der Plan", attachments: [fileId], sendAt: now + 120_000 }));
  // The file's page is protected before the message is due.
  await run("UPDATE pages SET protected_at=? WHERE id=?", "2026-12-01 00:00:00", page);
  assert.equal(await extras.sendScheduledMessages(now + 130_000), 0);
  assert.equal(await one("SELECT 1 x FROM chat_messages WHERE id=?", planned.id), undefined, "no message without its file");
});

test("a message sent later in an encrypted space takes only a well-formed ciphertext", async () => {
  const vault = createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Tresor später" })).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  const channelId = id();
  const nameCipher = JSON.stringify({ v: 1, d: Buffer.from("name").toString("base64") });
  await act(olga, { action: "chat.channel.create", id: channelId, spaceId: vault, nameCipher });
  const e2ee = await import("../modules/auth/e2ee");
  const cipher = await e2ee.encryptChat(await e2ee.newSpaceKey(1), channelId, id(), "Später");
  const sendAt = Date.now() + 120_000;
  assert.equal(await status(() => act(olga, { action: "chat.schedule", channelId, cipher: "nicht verschlüsselt", sendAt })), 400);
  createdResult(await act(olga, { action: "chat.schedule", channelId, cipher, sendAt }));
});

test("reminders become a notification about the message while it can be read", async () => {
  const g = await general(ed);
  const m = await send(ed, g.id, "Später lesen");
  const now = Date.now();
  await act(vera, { action: "chat.remind", messageId: m.id, at: now + 60_000 });
  assert.equal(await extras.fireChatReminders(now), 0);
  assert.equal(await extras.fireChatReminders(now + 61_000), 1);
  const n = await one<{ body: string; link: string; push_only: number | null }>("SELECT body,link,push_only FROM notifications WHERE user_id=? AND body LIKE 'Erinnerung%'", vera.id);
  assert.equal(n?.link, chat.messageLink(g.id, m.id));
  assert.equal(n?.push_only, null);
  assert.equal(localizedMessage(n!.body, "en"), "Reminder: message from Ed");
});

test("read receipts in direct conversations, off for both ways per person", async () => {
  const dm = createdResult(await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id] })).id;
  const m = await send(ed, dm, "Hallo");
  await act(vera, { action: "chat.read", channelId: dm, seq: m.seq });
  assert.deepEqual((await chat.channelInfo(ed, dm)).receipts, [{ userId: vera.id, seq: m.seq }]);
  await act(vera, { action: "chat.receipts", on: false });
  assert.deepEqual((await chat.channelInfo(ed, dm)).receipts, []);
  assert.equal((await chat.channelInfo(vera, dm)).receipts, undefined);
  await act(vera, { action: "chat.receipts", on: true });
});

test("encrypted spaces: channel names encrypted, notifications say only 'Neue Nachricht'", async () => {
  const vault = createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Tresor" })).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  const cipher = JSON.stringify({ v: 1, d: Buffer.from("name").toString("base64") });
  assert.equal(await status(() => act(olga, { action: "chat.channel.create", spaceId: vault, name: "Klartext" })), 400);
  const channelId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  await act(olga, { action: "chat.channel.create", id: channelId, spaceId: vault, nameCipher: cipher });
  const info = await chat.channelInfo(olga, channelId);
  assert.equal(info.name, null);
  assert.equal(info.nameCipher, cipher);
  await run("DELETE FROM notifications");
  await act(olga, { action: "chat.send", channelId, cipher, mentions: [ed.id] });
  const bodies = (await all<{ body: string }>("SELECT body FROM notifications WHERE user_id=?", ed.id)).map((n) => n.body);
  assert.deepEqual(bodies, ["Neue Nachricht"]);
  assert.equal(localizedMessage("Neue Nachricht", "en"), "New message");
});

test("administrators: chat on in new workspaces, or now in all of them", async () => {
  const admin: Identity = { ...(await account("Admin")), isAdmin: true };
  const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
  const before = await createWorkspace(olga.id, "Ohne");
  assert.equal((await one<{ modules_on: string | null }>("SELECT modules_on FROM workspaces WHERE id=?", before))!.modules_on, null);
  await saveInstanceSettings({ chatDefault: true });
  const fresh = await createWorkspace(olga.id, "Mit");
  assert.equal((await one<{ modules_on: string }>("SELECT modules_on FROM workspaces WHERE id=?", fresh))!.modules_on, '["chat"]');
  await saveInstanceSettings({ chatDefault: false });
  assert.equal(await status(() => act(olga, { action: "admin.chatOnAll" })), 403);
  const result = z.object({ changed: z.number() }).parse(await act(admin, { action: "admin.chatOnAll" }));
  assert.ok(result.changed >= 1);
  assert.equal((await chat.listChannels(olga, before)).enabled, true);
});

test("account merge and deletion take pins, messages sent later and reminders along", async () => {
  const admin: Identity = { ...(await account("Admin2")), isAdmin: true };
  const { mergeAccounts } = await import("../modules/auth/account-merge");
  const { deleteAccount } = await import("../modules/auth/account-deletion");
  const { transaction } = await import("../modules/platform/db");
  const g = await general(ed);
  const now = Date.now();
  // Ed's twin pins, plans a message and asks to be reminded; the merge
  // gives all three to Ed.
  const twin = await account("Ed Zwei");
  await run("INSERT INTO members VALUES(?,?,?)", wid, twin.id, "editor");
  const pinned = await send(olga, g.id, "Angepinnt");
  await act(twin, { action: "chat.pin", messageId: pinned.id });
  const planned = createdResult(await act(twin, { action: "chat.schedule", channelId: g.id, text: "Später", sendAt: now + 600_000 }));
  await act(twin, { action: "chat.remind", messageId: pinned.id, at: now + 600_000 });
  await mergeAccounts(admin, twin.id, ed.id);
  assert.equal((await one<{ pinned_by: string }>("SELECT pinned_by FROM chat_messages WHERE id=?", pinned.id))!.pinned_by, ed.id);
  assert.equal((await one<{ user_id: string }>("SELECT user_id FROM chat_scheduled WHERE id=?", planned.id))!.user_id, ed.id);
  assert.equal((await all("SELECT 1 FROM chat_reminders WHERE user_id=? AND message_id=?", ed.id, pinned.id)).length, 1);
  await act(ed, { action: "chat.schedule.cancel", id: planned.id });
  await run("DELETE FROM chat_reminders WHERE user_id=?", ed.id);
  // Deletion: nothing goes out or reminds as the deleted account, and the
  // pin stays without who set it.
  const leaving = await account("Lea");
  await run("INSERT INTO members VALUES(?,?,?)", wid, leaving.id, "editor");
  const other = await send(olga, g.id, "Noch einer");
  await act(leaving, { action: "chat.pin", messageId: other.id });
  await act(leaving, { action: "chat.schedule", channelId: g.id, text: "Nie", sendAt: now + 600_000 });
  await act(leaving, { action: "chat.remind", messageId: other.id, at: now + 600_000 });
  await run("UPDATE users SET disabled=1 WHERE id=?", leaving.id);
  await transaction(async () => await deleteAccount(admin, leaving.id));
  for (const table of ["chat_scheduled", "chat_reminders"]) assert.equal(await one(`SELECT 1 FROM ${table} WHERE user_id=?`, leaving.id), undefined, table);
  const kept = await one<{ pinned_at: number | null; pinned_by: string | null }>("SELECT pinned_at,pinned_by FROM chat_messages WHERE id=?", other.id);
  assert.ok(kept!.pinned_at);
  assert.equal(kept!.pinned_by, null);
});
