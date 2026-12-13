// "Olga schreibt …" in the chat (#951, modules/chat/chat-typing.ts,
// modules/chat/chat-typing-client.ts): the writing tab's throttle, the reading tab's
// TTL and line, and on the server: only people who may read the
// conversation hear it (never the writer), nothing but ids (also in
// encrypted spaces), "Anzeigen, wenn ich schreibe", the rate limit, threads,
// and that a sent message ends it.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isZodRejection, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-chat-typing-"));
const { id, one, run, tableColumns } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const chat = { ...(await import("../modules/chat/chat")), ...(await import("../modules/chat/chat-access")), ...(await import("../modules/chat/chat-messages")) };
const typing = await import("../modules/chat/chat-typing");
const client = await import("../modules/chat/chat-typing-client");
const live = { ...(await import("../modules/workspaces/workspace-live")), ...(await import("../modules/app-shell/watch-workspace")) };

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
  vera = await account("Vera"),
  gus = await account("Gus");
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY name LIMIT 1", wid))!.id;
const general = async (as: Identity, spaceId = team) => (await chat.listChannels(as, wid)).channels.find((c) => c.general && c.spaceId === spaceId)!;

const typingEvent = z.object({ type: z.literal("typing"), chat: z.string() });
const sentMessage = z.object({ message: z.object({ id: z.string() }) });

// Every listener's events while `fn` runs, after a round of the live channel.
async function heard(fn: () => Promise<void>) {
  const events = new Map<string, object[]>();
  const stops = [olga, ed, vera, gus].map((person) => {
    events.set(person.name, []);
    return live.watchWorkspace(person, wid, (event) => {
      const parsed: unknown = JSON.parse(event.replace(/^data: /, "").trim());
      assert.ok(parsed instanceof Object);
      if ("type" in parsed && parsed.type === "typing") {
        events.get(person.name)!.push(parsed);
      }
    });
  });
  try {
    await fn();
    await live.tick();
  } finally {
    for (const stop of stops) stop();
  }
  return events;
}

test("schema 183: users.chat_typing, import keys and authors", async () => {
  assert.ok((await tableColumns("users")).includes("chat_typing"));
  assert.ok((await tableColumns("chat_messages")).includes("import_key"));
  assert.ok((await tableColumns("chat_messages")).includes("import_author"));
  assert.ok((await tableColumns("chat_channels")).includes("import_key"));
});

test("the writing tab: a start at most every 3 s, one stop after a start", () => {
  const th = new client.TypingThrottle();
  assert.equal(th.next(true, 1000), "start");
  assert.equal(th.next(true, 2000), null);
  assert.equal(th.next(true, 3999), null);
  assert.equal(th.next(true, 4000), "start");
  assert.equal(th.next(false, 4500), "stop");
  // Nothing to end twice, nor long after the last start.
  assert.equal(th.next(false, 4600), null);
  assert.equal(th.next(true, 5000), "start");
  assert.equal(th.next(false, 5000 + client.TYPING_TTL_MS + 1), null);
});

test("the reading tab: each word counts 6 s, a stop ends it, per place; the line", () => {
  const me = "me";
  let list = client.applyTyping([], { user: "a", thread: null }, 0);
  list = client.applyTyping(list, { user: "b", thread: null }, 1000);
  list = client.applyTyping(list, { user: "c", thread: "t1" }, 1000);
  list = client.applyTyping(list, { user: me, thread: null }, 1000);
  assert.deepEqual(client.typersIn(list, null, me, 2000), ["a", "b"]);
  assert.deepEqual(client.typersIn(list, "t1", me, 2000), ["c"]);
  // a's word is too old; b stopped.
  assert.deepEqual(client.typersIn(list, null, me, client.TYPING_TTL_MS + 1), ["b"]);
  list = client.applyTyping(list, { user: "b", thread: null, stop: true }, 2000);
  assert.deepEqual(client.typersIn(list, null, me, 2001), ["a"]);
  const de = (d: string) => d;
  const en = (_: string, e: string) => e;
  assert.equal(client.typingLine([], de), "");
  assert.equal(client.typingLine(["Olga"], de), "Olga schreibt …");
  assert.equal(client.typingLine(["Olga", "Ben"], en), "Olga and Ben are typing …");
  assert.equal(client.typingLine(["Olga", "Ben", "Ed"], de), "Olga, Ben und 1 weitere Person schreiben …");
  assert.equal(client.typingLine(["Olga", "Ben", "Ed", "Ida"], en), "Olga, Ben and 2 others are typing …");
});

test("the server's state: kept 6 s, a repeat within 1.5 s not passed on again, a stop only after a start", () => {
  typing.resetTyping();
  const chatId = id(),
    user = id();
  assert.equal(typing.noteTyping({ chat: chatId, thread: null, user, on: false }, 0), false);
  assert.equal(typing.noteTyping({ chat: chatId, thread: null, user, on: true }, 1000), true);
  assert.equal(typing.noteTyping({ chat: chatId, thread: null, user, on: true }, 1500), false);
  assert.equal(typing.noteTyping({ chat: chatId, thread: null, user, on: true }, 4000), true);
  assert.deepEqual(typing.typingIn(chatId, 4000 + client.TYPING_TTL_MS - 1), [{ userId: user, threadId: null }]);
  assert.deepEqual(typing.typingIn(chatId, 4000 + client.TYPING_TTL_MS), []);
  assert.equal(typing.noteTyping({ chat: chatId, thread: null, user, on: false }, 4000 + client.TYPING_TTL_MS + 1), false);
  typing.resetTyping();
});

test("only who may read the conversation hears it – never the writer, never a guest; ids only", async () => {
  typing.resetTyping();
  const g = await general(olga);
  const dm = createdResult(await act(olga, { action: "chat.dm.open", workspaceId: wid, userIds: [ed.id] }));
  const events = await heard(async () => {
    assert.deepEqual(await act(olga, { action: "chat.typing", channelId: g.id, on: true }), { sent: true });
    assert.deepEqual(await act(olga, { action: "chat.typing", channelId: dm.id, on: true }), { sent: true });
  });
  assert.deepEqual(events.get("Olga"), []);
  assert.deepEqual(events.get("Gus"), []);
  assert.deepEqual(events.get("Vera"), [{ type: "typing", chat: g.id, thread: null, user: olga.id }]);
  assert.deepEqual(
    events.get("Ed")!.map((e) => typingEvent.parse(e).chat).sort(),
    [g.id, dm.id].sort(),
  );
  // Who writes now, for a tab that opens the conversation.
  assert.deepEqual((await typing.channelTyping(ed, dm.id)).typing, [{ userId: olga.id, threadId: null }]);
  assert.deepEqual((await typing.channelTyping(olga, dm.id)).typing, []);
  assert.equal(await status(() => typing.channelTyping(vera, dm.id)), 404);
  // A guest of the workspace and a stranger may not say it.
  assert.equal(await status(() => act(gus, { action: "chat.typing", channelId: g.id, on: true })), 404);
  // A read-only token neither.
  assert.equal(await status(() => act({ ...ed, apiScope: "read" }, { action: "chat.typing", channelId: g.id, on: true })), 403);
  typing.resetTyping();
});

test("a stop and a sent message end it for the others", async () => {
  typing.resetTyping();
  const g = await general(olga);
  await act(ed, { action: "chat.typing", channelId: g.id, on: true });
  const stopped = await heard(async () => {
    assert.deepEqual(await act(ed, { action: "chat.typing", channelId: g.id, on: false }), { sent: true });
  });
  assert.deepEqual(stopped.get("Olga"), [{ type: "typing", chat: g.id, thread: null, user: ed.id, stop: true }]);
  await act(ed, { action: "chat.typing", channelId: g.id, on: true });
  const sent = await heard(async () => {
    await act(ed, { action: "chat.send", channelId: g.id, text: "Fertig" });
  });
  assert.deepEqual(sent.get("Vera"), [{ type: "typing", chat: g.id, thread: null, user: ed.id, stop: true }]);
  assert.deepEqual(typing.typingIn(g.id), []);
  typing.resetTyping();
});

test("threads: only a top-level message of the conversation", async () => {
  typing.resetTyping();
  const g = await general(olga);
  const parent = sentMessage.parse(await act(olga, { action: "chat.send", channelId: g.id, text: "Frage" })).message;
  const reply = sentMessage.parse(await act(ed, { action: "chat.send", channelId: g.id, text: "Antwort", threadId: parent.id })).message;
  const events = await heard(async () => {
    await act(ed, { action: "chat.typing", channelId: g.id, threadId: parent.id, on: true });
  });
  assert.deepEqual(events.get("Olga"), [{ type: "typing", chat: g.id, thread: parent.id, user: ed.id }]);
  assert.equal(await status(() => act(ed, { action: "chat.typing", channelId: g.id, threadId: reply.id, on: true })), 404);
  assert.equal(await status(() => act(ed, { action: "chat.typing", channelId: g.id, threadId: id(), on: true })), 404);
  typing.resetTyping();
});

test("encrypted spaces: the same ids, never any text", async () => {
  typing.resetTyping();
  const vault = createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Tresor" }));
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault.id);
  const g = await general(olga, vault.id);
  assert.equal(g.encrypted, true);
  const events = await heard(async () => {
    await act(olga, { action: "chat.typing", channelId: g.id, on: true });
  });
  for (const list of events.values()) for (const e of list) assert.deepEqual(Object.keys(e).sort(), ["chat", "thread", "type", "user"]);
  assert.equal(events.get("Ed")!.length, 1);
  typing.resetTyping();
});

test("'Anzeigen, wenn ich schreibe' off: nothing goes out; on by default", async () => {
  typing.resetTyping();
  const g = await general(olga);
  assert.equal((await chat.listChannels(vera, wid)).showTyping, true);
  await act(vera, { action: "chat.typing", channelId: g.id, on: true });
  const events = await heard(async () => {
    assert.deepEqual(await act(vera, { action: "chat.showTyping", on: false }), { showTyping: false });
  });
  // Switching it off ends what the others saw.
  assert.deepEqual(events.get("Olga"), [{ type: "typing", chat: g.id, thread: null, user: vera.id, stop: true }]);
  assert.equal((await chat.listChannels(vera, wid)).showTyping, false);
  const silent = await heard(async () => {
    assert.deepEqual(await act(vera, { action: "chat.typing", channelId: g.id, on: true }), { sent: false });
  });
  assert.deepEqual(silent.get("Olga"), []);
  assert.deepEqual(typing.typingIn(g.id), []);
  await act(vera, { action: "chat.showTyping", on: true });
  assert.equal((await one<{ chat_typing: number | null }>("SELECT chat_typing FROM users WHERE id=?", vera.id))?.chat_typing, null);
  typing.resetTyping();
});

test("rate limit: at most 40 a minute per person, more is dropped quietly", async () => {
  typing.resetTyping();
  const g = await general(olga);
  const at = Date.now() + 10 * 60_000;
  let sent = 0;
  for (let i = 0; i < 60; i++) {
    // Each would be passed on (the state is forgotten in between): 60 in 30 s.
    const result = await typing.setTyping(olga, { channelId: g.id, on: true }, at + i * 500);
    if (result.sent) sent++;
    typing.resetTyping();
  }
  assert.equal(sent, typing.TYPING_PER_MINUTE);
  typing.resetTyping();
});
