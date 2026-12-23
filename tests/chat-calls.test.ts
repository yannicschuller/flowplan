// Calls in the chat (#951 with #952, modules/chat/chat-calls.ts): channels and direct
// conversations as call contexts with the chat's rights, the live signal
// only to their readers, the announcement in the conversation, ringing
// (direct conversations ring everyone, channels only the people the
// announcement mentions), quiet rings for do not disturb and the ring's
// push, marked as a call.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isZodRejection, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-calls-"));
const { all, id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const chat = { ...(await import("../modules/chat/chat")), ...(await import("../modules/chat/chat-access")), ...(await import("../modules/chat/chat-messages")) };
const store = await import("../modules/calls/store");
const { contextRight } = await import("../modules/calls/rights");
const chatCalls = await import("../modules/chat/chat-calls");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(as: Identity, input: Input) => await api.command(as, input);
const sentMessage = z.object({ message: z.object({ id: z.string() }) });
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
  vera = await account("Vera"),
  gus = await account("Gus"),
  out = await account("Olaf");
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat", "calls"] });
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
const general = (await chat.listChannels(ed, wid)).channels.find((c) => c.general && c.spaceId === team)!;
const client = () => id();
const ringsTo = (person: string) => all<{ body: string; subtype: string; link: string; push_only: number }>("SELECT body,subtype,link,push_only FROM notifications WHERE user_id=? AND subtype='call_ring'", person);

test("call contexts: the chat's rights – readers listen, posters speak, nobody else", async () => {
  const ch = { kind: "channel" as const, id: general.id };
  assert.equal(await contextRight(ed, ch), "speak");
  assert.equal(await contextRight(vera, ch), "speak", "every reader of a space may comment, so post");
  assert.equal(await contextRight({ ...vera, apiScope: "read" }, ch), "listen");
  assert.equal(await contextRight(gus, ch), null);
  assert.equal(await contextRight(out, ch), null);
  // The kind must match the conversation.
  assert.equal(await contextRight(ed, { kind: "direct", id: general.id }), null);
  // A private channel: its members only.
  const secret = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "geheim", private: true }));
  assert.equal(await contextRight(vera, { kind: "channel", id: secret.id }), null);
  assert.equal(await contextRight(ed, { kind: "channel", id: secret.id }), "speak");
  // A direct conversation: its members only.
  const dm = createdResult(await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id] }));
  assert.equal(await contextRight(vera, { kind: "direct", id: dm.id }), "speak");
  assert.equal(await contextRight(olga, { kind: "direct", id: dm.id }), null);
  // Archived: no calls; chat or calls off: none.
  const old = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "alt" }));
  await act(ed, { action: "chat.channel.update", channelId: old.id, archived: true });
  assert.equal(await status(() => store.joinCall(ed, { kind: "channel", id: old.id }, client())), 409);
  await act(olga, { action: "workspace.modules", workspaceId: wid, turnOff: ["chat"] });
  assert.equal(await contextRight(ed, ch), null);
  await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
  await act(olga, { action: "workspace.modules", workspaceId: wid, turnOff: ["calls"] });
  assert.equal(await contextRight(ed, ch), null);
  await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["calls"] });
});

test("the live signal names a conversation's call only to its readers", async () => {
  const { tick, callsChanged } = await import("../modules/workspaces/workspace-live");
  const { watchWorkspace } = await import("../modules/app-shell/watch-workspace");
  const dm = createdResult(await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id] }));
  const signal = z.object({ type: z.string(), calls: z.array(z.string()).optional() });
  const listen = (person: Identity) => {
    const got: z.infer<typeof signal>[] = [];
    const stop = watchWorkspace(person, wid, (event) => got.push(signal.parse(JSON.parse(event.replace(/^data: /, "").trim()))));
    return { got, stop };
  };
  const v = listen(vera),
    o = listen(olga),
    g = listen(gus);
  await tick();
  callsChanged([`direct:${dm.id}`, `channel:${general.id}`]);
  await tick();
  const calls = (l: ReturnType<typeof listen>) => l.got.find((e) => e.type === "changed")?.calls ?? [];
  assert.deepEqual(calls(v).sort(), [`channel:${general.id}`, `direct:${dm.id}`].sort());
  assert.deepEqual(calls(o), [`channel:${general.id}`]);
  assert.deepEqual(calls(g), []);
  for (const l of [v, o, g]) l.stop();
});

test("ringing: a direct conversation rings everyone in it, a channel only whom the announcement mentions", () => {
  assert.deepEqual(chatCalls.ringTargets("direct", ["a", "b", "c"], [], "a"), ["b", "c"]);
  assert.deepEqual(chatCalls.ringTargets("channel", ["a", "b"], ["c", "a", "c"], "a"), ["c"]);
  assert.deepEqual(chatCalls.ringTargets("channel", [], [], "a"), []);
});

test("starting a call in a direct conversation: the announcement rings the others, with a push marked as a call", async () => {
  const dm = createdResult(await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id, olga.id] }));
  const context = { kind: "direct" as const, id: dm.id };
  // No announcement without being in the call.
  assert.equal(await status(() => act(ed, { action: "chat.send", channelId: dm.id, text: "", call: true })), 409);
  assert.notEqual(localizedMessage(chatCalls.CHAT_CALL_TEXTS.notInCall, "en"), chatCalls.CHAT_CALL_TEXTS.notInCall);
  const heard: { to: string[]; quiet: string[] }[] = [];
  const forget = store.registerCallRingHook("test", (ring) => {
    heard.push({ to: [...ring.to].sort(), quiet: ring.quiet });
  });
  // Olga does not want to be disturbed: rung quietly, no push.
  await act(olga, { action: "chat.dnd", until: Date.now() + 3_600_000 });
  const { call } = await store.joinCall(ed, context, client());
  const sent = (z.object({ message: z.object({ id: z.string(), callId: z.string() }) }).parse(await act(ed, { action: "chat.send", channelId: dm.id, text: "", call: true }))).message;
  assert.equal(sent.callId, call.id);
  assert.deepEqual(heard, [{ to: [vera.id, olga.id].sort(), quiet: [olga.id] }]);
  const [push] = await ringsTo(vera.id);
  assert.equal(push.link, `#chat/${dm.id}`);
  assert.equal(Number(push.push_only), 1, "never in the inbox");
  assert.equal(localizedMessage(push.body, "en"), "Ed is calling you");
  assert.deepEqual(await ringsTo(olga.id), []);
  // The push goes only while the call runs without the person.
  assert.equal(await chatCalls.ringStillOn(vera.id, push.link), true);
  await store.joinCall(vera, context, client());
  assert.equal(await chatCalls.ringStillOn(vera.id, push.link), false);
  // The conversation's notification names the call.
  const told = await one<{ body: string }>("SELECT body FROM notifications WHERE user_id=? AND link=?", vera.id, `#chat/${dm.id}/${sent.id}`);
  assert.equal(told?.body, "Ed hat einen Anruf gestartet");
  assert.equal(localizedMessage(told!.body, "en"), "Ed started a call");
  forget();
  await act(olga, { action: "chat.dnd", until: null });
});

test("a channel's call shows a notice; only the mentioned people ring – never through POST /api/calls/ring", async () => {
  const context = { kind: "channel" as const, id: general.id };
  const heard: string[][] = [];
  const forget = store.registerCallRingHook("test", (ring) => {
    heard.push(ring.to);
  });
  const edClient = client();
  const { call } = await store.joinCall(ed, context, edClient);
  // @channel rings nobody, a plain announcement neither.
  await act(ed, { action: "chat.send", channelId: general.id, text: "Kurzer Call <!channel>", call: true });
  assert.deepEqual(heard, []);
  await act(ed, { action: "chat.send", channelId: general.id, text: `Komm dazu <@${vera.id}> <@${gus.id}>`, call: true });
  // Gus is a guest: no access, no ring.
  assert.deepEqual(heard, [[vera.id]]);
  assert.equal(await status(() => store.ringCall(ed, call.id, edClient, [olga.id])), 403);
  assert.notEqual(localizedMessage(store.RING_CHANNEL, "en"), store.RING_CHANNEL);
  // A direct conversation may ring by hand, its members only.
  const dm = createdResult(await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [olga.id] }));
  const dmClient = client();
  const dmCall = await store.joinCall(ed, { kind: "direct", id: dm.id }, dmClient);
  assert.equal((await store.ringCall(ed, dmCall.call.id, dmClient, [olga.id, vera.id])).rung, 1);
  forget();
  // The message shows the call it announced.
  const messages = (await chat.channelMessages(vera, { channelId: general.id })).messages;
  assert.equal(messages.at(-1)?.callId, call.id);
});

test("who may post starts a conversation's call; outsiders do not even see it", async () => {
  const fresh = createdResult(await act(ed, { action: "chat.channel.create", spaceId: team, name: "zuhören" }));
  const reader: Identity = { ...vera, apiScope: undefined };
  // Vera may post (comment rights): she can start it.
  const started = await store.joinCall(reader, { kind: "channel", id: fresh.id }, client());
  assert.equal(started.right, "speak");
  await store.leaveCall(reader, started.call.id, (await one<{ client_id: string }>("SELECT client_id FROM call_members WHERE call_id=? AND user_id=?", started.call.id, vera.id))!.client_id);
  // Outsiders neither see nor join it.
  assert.equal(await status(() => store.callState(out, { kind: "channel", id: fresh.id })), 404);
});

test("a ring's push names the call, its context and the caller for the app (#955)", async () => {
  const dm = createdResult(await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [olga.id, vera.id] }));
  assert.equal(await chatCalls.ringPushData(`#chat/${crypto.randomUUID()}`, "Ed"), null, "no call: nothing to ring for");
  const joined = await store.joinCall(ed, { kind: "direct", id: dm.id }, client());
  assert.deepEqual(await chatCalls.ringPushData(`#chat/${dm.id}`, "Ed"), { type: "call", call: joined.call.id, context: `direct:${dm.id}`, by: "Ed" });
  assert.equal(await chatCalls.ringPushData(`#chat/${dm.id}/${dm.id}`, "Ed"), null, "a message's link is no ring");
  assert.equal(await chatCalls.ringPushData(null, "Ed"), null);
});

test("“Reply” on a chat message's notification answers in its conversation, a thread's in the thread (#955)", async () => {
  const { notificationAction } = await import("../modules/notifications/notification-actions");
  const { notificationCategory, NOTIFICATION_CATEGORIES, chatMessageOf } = await import("../modules/notifications/notification-targets");
  const dm = createdResult(await act(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id] }));
  const sent = sentMessage.parse(await act(ed, { action: "chat.send", channelId: dm.id, messageId: id(), text: "Kommst du morgen?" }));
  const link = `#chat/${dm.id}/${sent.message.id}`;
  assert.deepEqual(chatMessageOf(link), { channelId: dm.id, messageId: sent.message.id });
  const note = (await one<{ id: string; kind: string; link: string }>("SELECT id,kind,link FROM notifications WHERE user_id=? AND link=?", vera.id, link))!;
  assert.ok(note, "a direct message notifies");
  assert.equal(await notificationCategory({ ...note, page_id: null, row_id: null, thread_id: null }, true), NOTIFICATION_CATEGORIES.comment);
  assert.equal(await notificationCategory({ ...note, page_id: null, row_id: null, thread_id: null }, false), NOTIFICATION_CATEGORIES.read, "without content only “Mark as read”");
  await notificationAction(vera, { action: "reply", notificationId: note.id, text: "Ja, um neun." });
  const answer = await one<{ author_id: string; thread_id: string | null }>("SELECT author_id,thread_id FROM chat_messages WHERE channel_id=? AND text=?", dm.id, "Ja, um neun.");
  assert.equal(answer?.author_id, vera.id);
  assert.equal(answer?.thread_id, null);
  // A reply in a thread: the answer goes into that thread.
  const inThread = sentMessage.parse(await act(ed, { action: "chat.send", channelId: dm.id, messageId: id(), text: "Und danach?", threadId: sent.message.id }));
  const threadNote = await one<{ id: string }>("SELECT id FROM notifications WHERE user_id=? AND link=?", vera.id, `#chat/${dm.id}/${inThread.message.id}`);
  assert.ok(threadNote, "a reply in the thread one wrote in notifies");
  await notificationAction(vera, { action: "reply", notificationId: threadNote.id, text: "Essen." });
  const threaded = await one<{ thread_id: string | null }>("SELECT thread_id FROM chat_messages WHERE channel_id=? AND text=?", dm.id, "Essen.");
  assert.equal(threaded?.thread_id, sent.message.id);
});

test("the desktop app's feed includes the chat's push-only notifications on request, never a ring (#955)", async () => {
  const { notificationFeed } = await import("../modules/notifications/notification-feed");
  const dm = createdResult(await act(olga, { action: "chat.dm.open", workspaceId: wid, userIds: [ed.id] }));
  const sent = sentMessage.parse(await act(olga, { action: "chat.send", channelId: dm.id, messageId: id(), text: "Hast du kurz Zeit?" }));
  const withChat = await notificationFeed(ed, null, { pushOnly: true });
  assert.ok(withChat.notifications.some((n) => n.url.includes(sent.message.id)), "the direct message is there");
  assert.equal(withChat.quiet, false, "not silenced: no do not disturb");
  assert.ok(!withChat.notifications.some((n) => /ruft dich an|is calling/.test(n.text)), "no rings");
  const plain = await notificationFeed(ed, null);
  assert.equal(plain.quiet, undefined, "older apps get the feed as before");
});
