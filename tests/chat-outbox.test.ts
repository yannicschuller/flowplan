// One's own messages the server has not confirmed (lib/chat-outbox.ts): kept
// when one leaves the conversation or reloads, gone once sent, given up or
// signed out, and never on the device for an encrypted conversation.
import test from "node:test";
import assert from "node:assert/strict";
import { chatDraftKey, forgetChatDrafts, forgetConversationDrafts, writeChatDraft } from "../lib/chat-drafts";
import { dropUnsent, forgetUnsentInTab, inOrder, keepUnsent, onUnsentChange, UNSENT_DAYS, unsentKey, unsentOf } from "../lib/chat-outbox";
import { PENDING_SEQ, type ChatMessage } from "../lib/chat-client";
import { chatUnsentFlag } from "../lib/chat-unsent-flag";

const NOW = 1_800_000_000_000;
const memory = () => {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
};
const message = (id: string, over: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id, channelId: "c1", seq: PENDING_SEQ + 1, text: `Text ${id}`, createdAt: NOW, attachments: [{ id: "f1", name: "a.png", mime: "image/png", size: 1, url: "/api/files/f1" }], threadId: null, alsoChannel: false, pending: true, ...over }) as unknown as ChatMessage;
const reload = () => forgetUnsentInTab();

test("a message on its way is found again after a reload, as not sent, with its files", () => {
  reload();
  const s = memory();
  keepUnsent("u1", message("m1"), true, s, NOW);
  assert.equal(unsentOf("u1", "c1", true, s, NOW)[0].pending, true, "in this tab it is still on its way");
  reload();
  const [found] = unsentOf("u1", "c1", true, s, NOW);
  assert.equal(found.failed, true);
  assert.equal(found.pending, false);
  assert.equal(found.text, "Text m1");
  assert.equal(found.attachments[0].id, "f1");
  assert.deepEqual(unsentOf("u2", "c1", true, s, NOW), []);
  assert.deepEqual(unsentOf("u1", "c2", true, s, NOW), []);
  dropUnsent("u1", "c1", ["m1"], s, NOW);
  assert.equal(s.map.size, 0);
  assert.deepEqual(unsentOf("u1", "c1", true, s, NOW), []);
});

test("an encrypted conversation's message stays in the tab only", () => {
  reload();
  const s = memory();
  keepUnsent("u1", message("m1", { pending: false, failed: true }), false, s, NOW);
  assert.equal(s.map.size, 0);
  assert.equal(unsentOf("u1", "c1", false, s, NOW).length, 1);
  reload();
  assert.equal(unsentOf("u1", "c1", false, s, NOW).length, 0);
});

test("signing out, a conversation that became encrypted, and thirty days remove them", () => {
  reload();
  const s = memory();
  keepUnsent("u1", message("m1"), true, s, NOW);
  keepUnsent("u1", message("m2", { channelId: "c10" }), true, s, NOW);
  keepUnsent("u2", message("m3"), true, s, NOW);
  writeChatDraft(chatDraftKey("u1", "c1"), { text: "Entwurf", refs: [] }, s, NOW);
  forgetConversationDrafts("u1", "c1", s);
  assert.deepEqual([...s.map.keys()], [unsentKey("u1", "c10"), unsentKey("u2", "c1")]);
  forgetChatDrafts("u1", s);
  assert.deepEqual([...s.map.keys()], [unsentKey("u2", "c1")]);
  assert.deepEqual(unsentOf("u1", "c10", true, s, NOW), []);
  reload();
  assert.equal(unsentOf("u2", "c1", true, s, NOW + (UNSENT_DAYS + 1) * 86_400_000).length, 0);
  forgetChatDrafts(undefined, s);
  assert.equal(s.map.size, 0);
});

test("whoever shows the conversation hears of a change, and broken storage breaks nothing", () => {
  reload();
  let calls = 0;
  const stop = onUnsentChange(() => calls++);
  const blocked = { getItem: () => "{no json", setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("full"); } };
  assert.doesNotThrow(() => keepUnsent("u1", message("m1"), true, blocked, NOW));
  assert.equal(calls, 1);
  assert.equal(unsentOf("u1", "c1", true, blocked, NOW).length, 1);
  stop();
});

test("messages of one conversation go out one after the other, also behind a refused one", async () => {
  const log: string[] = [];
  const task = (name: string, ms: number, refuse = false) => () =>
    new Promise<void>((resolve, reject) => {
      log.push(`${name}>`);
      setTimeout(() => (log.push(`<${name}`), refuse ? reject(new Error(name)) : resolve()), ms);
    });
  await Promise.all([inOrder("c", task("a", 30)), inOrder("c", task("b", 5, true)).catch(() => {}), inOrder("c", task("d", 1))]);
  assert.deepEqual(log, ["a>", "<a", "b>", "<b", "d>", "<d"]);
});

// "Back online, everything sent." must not be said beside "Not sent.".
test("an unsent message is known without the chat: in this tab, on the device, only one's own", () => {
  reload();
  const s = memory();
  assert.equal(chatUnsentFlag("u1", s), false);
  keepUnsent("u1", message("a"), false, s, NOW);
  assert.equal(chatUnsentFlag("u1", s), true, "encrypted: only in the tab");
  assert.equal(chatUnsentFlag("u2", s), false);
  dropUnsent("u1", "c1", ["a"], s, NOW);
  assert.equal(chatUnsentFlag("u1", s), false);
  keepUnsent("u1", message("b"), true, s, NOW);
  reload();
  assert.equal(chatUnsentFlag("u1", s), true, "kept on the device");
  dropUnsent("u1", "c1", ["b"], s, NOW);
  assert.equal(chatUnsentFlag("u1", s), false);
});
