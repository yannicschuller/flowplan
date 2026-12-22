// Chat messages and mentions as conversations in the apps (#1468,
// modules/notifications/push-conversation.ts): the conversation, the sender and the short
// text for the encrypted push – never for end-to-end encrypted messages,
// never for a ring, never for other notifications.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-push-conversation-"));
const { id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const chat = await import("../modules/chat/chat");
const { pushConversation } = await import("../modules/notifications/push-conversation");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const act = async (as: Identity, input: Record<string, unknown>) => (await api.command(as, input)) as Record<string, unknown>;
const olga = await account("Olga"),
  ed = await account("Ed"),
  vera = await account("Vera");
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "editor");
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
const general = (await chat.listChannels(ed, wid)).channels.find((c) => c.general && c.spaceId === team)!;

const noteOf = (user: string, link: string) =>
  one<{ user_id: string; kind: string; link: string; subtype: string; params: string; actor_id: string; excerpt: string }>(
    "SELECT user_id,kind,link,subtype,params,actor_id,excerpt FROM notifications WHERE user_id=? AND link=?",
    user,
    link,
  );

test("a direct message: the sender, the text, no title", async () => {
  const dm = (await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id] })) as { id: string };
  const sent = (await act(ed, { action: "chat.send", channelId: dm.id, messageId: id(), text: "Kommst du morgen?" })) as { message: { id: string } };
  const note = (await noteOf(vera.id, `#chat/${dm.id}/${sent.message.id}`))!;
  assert.ok(note);
  assert.deepEqual(await pushConversation(note, "de"), {
    id: dm.id,
    message: sent.message.id,
    title: null,
    group: false,
    sender: "Ed",
    senderId: ed.id,
    text: "Kommst du morgen?",
  });
  // An end-to-end encrypted message: nothing (the server cannot read it).
  await run("UPDATE chat_messages SET cipher=? WHERE id=?", "x", sent.message.id);
  assert.equal(await pushConversation(note, "de"), null);
  // A ring or a notification of another kind: nothing.
  assert.equal(await pushConversation({ ...note, subtype: "call_ring" }, "de"), null);
  assert.equal(await pushConversation({ ...note, kind: "comment" }, "de"), null);
  assert.equal(await pushConversation({ ...note, link: "#page=x" }, "de"), null);
});

test("a group conversation is named after its other members; a mention in a channel after the channel", async () => {
  const dm = (await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id, olga.id] })) as { id: string };
  const sent = (await act(ed, { action: "chat.send", channelId: dm.id, messageId: id(), text: "Hallo zusammen" })) as { message: { id: string } };
  const note = (await noteOf(vera.id, `#chat/${dm.id}/${sent.message.id}`))!;
  const conversation = (await pushConversation(note, "en"))!;
  assert.equal(conversation.group, true);
  assert.equal(conversation.title, "Ed, Olga");

  const mention = (await act(ed, { action: "chat.send", channelId: general.id, messageId: id(), text: `Schau mal <@${vera.id}>` })) as { message: { id: string } };
  const mentioned = (await noteOf(vera.id, `#chat/${general.id}/${mention.message.id}`))!;
  assert.equal(mentioned.kind, "mention");
  const inChannel = (await pushConversation(mentioned, "en"))!;
  assert.equal(inChannel.group, true);
  assert.equal(inChannel.title, "#General");
  assert.equal(inChannel.sender, "Ed");
  assert.equal((await pushConversation(mentioned, "de"))!.title, "#Allgemein");
});
