import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { PENDING_SEQ, readMark, type ChatMessage } from "../modules/chat/chat-client";
import { redactSecrets } from "../modules/platform/redact";
import { classifyError, type ClassifiedError } from "../modules/shared/error-kinds";
import { ApiError, friendlyError, isTransient } from "../modules/ui/ui/ui";

const settings = readFileSync("modules/chat/ui/channel-settings.tsx", "utf8");
const conversation = readFileSync("modules/chat/ui/chat-conversation.tsx", "utf8");

function section(source: string, start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, start);
  return stripTypeScriptTypes(source.slice(from, to));
}

const settingsCode = section(settings, "function settingsFailure(", "export function ChannelSettingsDialog(");
const chatCode = section(conversation, "class ChatLockedError", "export function ChatConversation(");
function session() {
  const alerts: ClassifiedError[] = [], warnings: string[][] = [];
  return {
    Error, ApiError, classifyError, redactSecrets, friendlyError, isTransient, deviceOffline: () => false,
    alerts, warnings, reportError: (failure: ClassifiedError) => { alerts.push(failure); },
    console: { warn: (...args: string[]) => warnings.push(args) },
    useCallback: <T>(fn: T) => fn, channel: { id: "room", mayPost: true }, channelId: "room",
    ctx: { workspaceId: "workspace", me: { name: "Writer" } }, me: "writer",
  };
}

test("settings actions return immediately, preserve refusals and never report raw failures or cancellations", async () => {
  const state = session();
  const run: (task: Promise<unknown>) => void = runInNewContext(settingsCode + "\nrunSettingsAction", state);
  const pending = Promise.withResolvers<void>();
  assert.equal(run(pending.promise), undefined);
  assert.equal(state.alerts.length, 0);
  pending.reject(new ApiError("A channel with that name already exists.", 409, false, { text: "private message" }));
  run(Promise.reject(new DOMException("cancelled", "AbortError")));
  run(Promise.reject(new Error("private topic")));
  run(Promise.reject(new ApiError("Bearer private-token", 403)));
  run(Promise.reject(new ApiError("private server response", 500)));
  await Promise.resolve();
  assert.deepEqual(state.alerts.map((e) => [e.kind, e.detail]), [
    ["conflict", "A channel with that name already exists."], ["unknown", undefined], ["forbidden", undefined], ["server", undefined],
  ]);
  assert.doesNotMatch(JSON.stringify(state.alerts), /private/);
});

test("joining refreshes the channel before members and never duplicates the inline failure on the final refresh", async () => {
  const code = settingsCode + section(settings, "const refresh = useCallback(", "const update =")
    + section(settings, "const join = async", "const reason =") + "\njoin";
  for (const refused of [true, false]) {
    const state = session();
    const requests: string[] = [], inline: string[] = [];
    const join: () => Promise<void> = runInNewContext(code, {
      ...state,
      run: async (save: () => Promise<boolean>) => {
        try { return await save(); }
        catch (cause) {
          assert.ok(cause instanceof Error);
          inline.push(cause.message);
          return undefined;
        }
      },
      api: async (url: string, body?: { action: string; channelId: string }) => {
        if (body) {
          assert.equal(body.channelId, "room");
          requests.push(body.action);
          if (refused) throw new ApiError("This channel is private.", 409);
          return true;
        }
        requests.push(url);
        if (refused || requests.includes("people")) throw new Error("private channel name");
        return state.channel;
      },
      setChannel: (value: typeof state.channel) => assert.equal(value, state.channel),
      onChanged: () => requests.push("changed"),
      load: async () => { requests.push("people"); },
    });
    await join();
    const refresh = "/api/chat/channel?id=room";
    assert.deepEqual(requests, refused ? ["chat.channel.join", refresh] : ["chat.channel.join", refresh, "changed", "people", refresh]);
    assert.deepEqual(inline, refused ? ["This channel is private."] : []);
    assert.deepEqual(state.alerts.map((e) => e.kind), refused ? [] : ["unknown"]);
  }
});

test("failed cross-posts stay retryable in both views and retry sends the same message once", async () => {
  const state = session();
  const posts: ChatMessage[] = [], replies: ChatMessage[] = [];
  const requests: { messageId: string; threadId: string; alsoChannel: boolean; text: string; attachments: string[] }[] = [];
  const code = chatCode + section(conversation, "const contentOf =", "const threadState = useThread(");
  const { send, actions }: {
    send: (text: string, files: ChatMessage["attachments"], thread: string, alsoChannel: boolean) => Promise<boolean>;
    actions: { retry: (message: ChatMessage) => void };
  } = runInNewContext(code + "\n({ send, actions })", {
    ...state, crypto, PENDING_SEQ, encrypted: false, thread: "parent", atEnd: { current: false }, setNewSince: () => null,
    conv: { put: (messages: ChatMessage[]) => posts.push(...messages) },
    threadState: { put: (messages: ChatMessage[]) => replies.push(...messages) },
    api: async (_url: string, body: typeof requests[number]) => {
      requests.push(body);
      if (requests.length === 1) throw new ApiError("Please wait 10 seconds.", 429);
      return { message: { ...posts[0], pending: false, seq: 17 } };
    },
  });
  const sent = send("private reply", [{ id: "file", name: "notes", url: "/file", mime: "text/plain", size: 1 }], "parent", true);
  assert.equal(posts[0].pending, true);
  assert.equal(await sent, true);
  assert.equal(posts[1].failed, true);
  assert.equal(posts[1].pending, false);
  assert.equal(posts[1].author?.id, "writer");
  assert.equal(actions.retry(posts[1]), undefined);
  assert.equal(posts[2].pending, true);
  await setImmediate();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(requests[1].messageId, posts[0].id);
  assert.equal(requests[1].threadId, "parent");
  assert.equal(requests[1].alsoChannel, true);
  assert.equal(requests[1].attachments[0], "file");
  assert.equal(posts[3].seq, 17);
  assert.deepEqual(posts, replies);
  assert.deepEqual(state.alerts.map((e) => e.detail), ["Please wait 10 seconds."]);
});

test("a failed read mark allows retry without resetting a newer mark or logging the message", async () => {
  const state = session();
  const messages = [{ seq: 7 }];
  const first = Promise.withResolvers<void>(), second = Promise.withResolvers<void>();
  const sent: number[] = [];
  const mark: () => void = runInNewContext(chatCode + section(conversation, "const markRead =", "useSubscription(") + "\nmarkRead", {
    ...state, readMark, readSent: { current: 0 }, atEnd: { current: true }, conv: { messages },
    document: { visibilityState: "visible" }, patchConversation: () => null,
    api: (_url: string, { seq }: { seq: number }) => {
      sent.push(seq);
      if (sent.length === 1) return first.promise;
      return sent.length === 2 ? second.promise : Promise.resolve();
    },
  });
  mark();
  messages.push({ seq: 8 });
  mark();
  first.reject(new Error("private message"));
  await Promise.resolve();
  mark();
  assert.deepEqual(sent, [7, 8]);
  second.reject(new TypeError("private message"));
  await Promise.resolve();
  mark();
  assert.deepEqual(sent, [7, 8, 8]);
  assert.deepEqual(state.warnings, [["Chat refresh failed"]]);
  assert.deepEqual(state.alerts, []);
});

test("delete waits for confirmation and catch-up, then refreshes the thread without a second alert", async () => {
  const state = session();
  const confirmed = Promise.withResolvers<boolean>(), caughtUp = Promise.withResolvers<void>();
  const order: string[] = [];
  const code = chatCode + section(conversation, "const actions: MessageActions", "const threadState = useThread(");
  const remove: (message: { id: string }) => void = runInNewContext(code + "\nactions.remove", {
    ...state, thread: "parent", t: (_de: string, en: string) => en, confirmDanger: () => confirmed.promise,
    api: async (_url: string, command: { action: string; messageId: string }) => {
      order.push(command.action, command.messageId);
    },
    conv: { catchUp: () => { order.push("catch up"); return caughtUp.promise; } },
    threadState: { reload: async () => { order.push("reload"); throw new Error("private reply"); } },
  });
  assert.equal(remove({ id: "reply" }), undefined);
  assert.deepEqual(order, []);
  confirmed.resolve(true);
  await setImmediate();
  assert.deepEqual(order, ["chat.delete", "reply", "catch up"]);
  caughtUp.resolve();
  await setImmediate();
  assert.deepEqual(order, ["chat.delete", "reply", "catch up", "reload"]);
  assert.deepEqual(state.alerts, []);
  assert.deepEqual(state.warnings, [["Chat refresh failed"]]);
});
