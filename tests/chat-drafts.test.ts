// A chat message typed but not sent, kept on the device (lib/chat-drafts.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { anyChatDrafts, chatDraftKey, DRAFT_DAYS, DRAFT_MAX_CHARS, DRAFTS_PER_ACCOUNT, forgetChatDrafts, forgetConversationDrafts, readChatDraft, writeChatDraft } from "../lib/chat-drafts";
import { UNSENT_PREFIX, unsentTab } from "../lib/chat-unsent-flag";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const storage = () => {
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
const draft = (text: string) => ({ text, refs: [] });

test("a draft per account, conversation and thread, with the people it names", () => {
  const s = storage();
  const ada = { label: "@Ada", token: "<@1>" };
  writeChatDraft(chatDraftKey("u1", "c1"), { text: "Hallo @Ada", refs: [ada, { label: "@Bob", token: "<@2>" }] }, s, NOW);
  writeChatDraft(chatDraftKey("u1", "c1", "t1"), draft("im Thread"), s, NOW);
  assert.deepEqual(readChatDraft(chatDraftKey("u1", "c1"), s, NOW), { text: "Hallo @Ada", refs: [ada] });
  assert.equal(readChatDraft(chatDraftKey("u1", "c1", "t1"), s, NOW)?.text, "im Thread");
  for (const other of [chatDraftKey("u2", "c1"), chatDraftKey("u1", "c2"), chatDraftKey("u1", "c1", "t2")]) assert.equal(readChatDraft(other, s, NOW), null);
});

test("emptied, too long or too old: gone, not an older state of it", () => {
  const s = storage();
  const key = chatDraftKey("u1", "c1");
  for (const text of ["", "  \n", "x".repeat(DRAFT_MAX_CHARS)]) {
    writeChatDraft(key, draft("vorher"), s, NOW);
    writeChatDraft(key, draft(text), s, NOW);
    assert.equal(s.map.size, 0);
  }
  writeChatDraft(key, draft("alt"), s, NOW);
  assert.ok(readChatDraft(key, s, NOW + DRAFT_DAYS * DAY));
  assert.equal(readChatDraft(key, s, NOW + DRAFT_DAYS * DAY + 1), null);
  assert.equal(s.map.size, 0);
  s.setItem(key, "{broken");
  assert.equal(readChatDraft(key, s, NOW), null);
});

test("the newest of an account stay, another account's are left alone", () => {
  const s = storage();
  writeChatDraft(chatDraftKey("u2", "c"), draft("fremd"), s, NOW);
  for (let i = 0; i <= DRAFTS_PER_ACCOUNT; i++) writeChatDraft(chatDraftKey("u1", `c${i}`), draft(`Text ${i}`), s, NOW + i);
  assert.equal([...s.map.keys()].filter((k) => k.includes(":u1:")).length, DRAFTS_PER_ACCOUNT);
  assert.equal(readChatDraft(chatDraftKey("u1", "c0"), s, NOW), null);
  assert.ok(readChatDraft(chatDraftKey("u2", "c"), s, NOW));
});

test("forgotten per conversation with its threads, per account, and all of them", () => {
  const s = storage();
  const fill = () => {
    for (const key of [chatDraftKey("u1", "c1"), chatDraftKey("u1", "c1", "t1"), chatDraftKey("u1", "c10"), chatDraftKey("u2", "c1")]) writeChatDraft(key, draft("x"), s, NOW);
    s.setItem("flowplan-offline-queue:u1", "[]");
  };
  fill();
  forgetConversationDrafts("u1", "c1", s);
  assert.deepEqual([...s.map.keys()], [chatDraftKey("u1", "c10"), chatDraftKey("u2", "c1"), "flowplan-offline-queue:u1"]);
  fill();
  forgetChatDrafts("u1", s);
  assert.deepEqual([...s.map.keys()].sort(), [chatDraftKey("u2", "c1"), "flowplan-offline-queue:u1"].sort());
  fill();
  forgetChatDrafts(undefined, s);
  assert.deepEqual([...s.map.keys()], ["flowplan-offline-queue:u1"]);
});

test("whether removing the offline copies would lose a message: a draft, or one not sent, of anyone", () => {
  const s = storage();
  const key = chatDraftKey("u1", "c1");
  assert.equal(anyChatDrafts(s, NOW), false);
  writeChatDraft(key, draft("angefangen"), s, NOW);
  assert.equal(anyChatDrafts(s, NOW), true);
  assert.equal(anyChatDrafts(s, NOW + DRAFT_DAYS * DAY + 1), false, "too old to be shown again");
  forgetChatDrafts(undefined, s);
  assert.equal(anyChatDrafts(s, NOW), false);
  s.setItem(`${UNSENT_PREFIX}u2:c1`, "[{}]");
  assert.equal(anyChatDrafts(s, NOW), true);
  forgetChatDrafts(undefined, s);
  // Waiting in this tab only (storage blocked).
  unsentTab.set(`${UNSENT_PREFIX}u1:c1`, [{ id: "m1" }]);
  assert.equal(anyChatDrafts(null, NOW), true);
  unsentTab.clear();
  assert.equal(anyChatDrafts(null, NOW), false);
});

test("a full or blocked storage never breaks writing", () => {
  const blocked = { length: 0, key: () => null, getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error("full"); } };
  assert.doesNotThrow(() => writeChatDraft(chatDraftKey("u", "c"), draft("x"), blocked));
});

test("only for a conversation known not to be encrypted, never for an edit or a call", () => {
  const read = (f: string) => readFileSync(new URL(`../components/chat/${f}`, import.meta.url), "utf8");
  const conversation = read("chat-conversation.tsx");
  // (`fresh`: not from a kept copy, which may be from before it was encrypted.)
  assert.match(conversation, /const keepsDrafts = conv\.fresh && conv\.channel\?\.encrypted === false;/);
  const given = [...conversation.matchAll(/deviceKey=\{([^}]*)\}/g)].map((m) => m[1]);
  assert.equal(given.length, 3);
  for (const value of given) assert.match(value, /^(keepsDrafts \? chatDraftKey\(me, channelId(, thread)?\) : undefined|deviceKey)$/);
  assert.match(conversation, /if \(encrypted\) forgetConversationDrafts\(me, channelId\)/);
  for (const file of ["chat-message.tsx", "chat-call.tsx"]) assert.ok(!read(file).includes("deviceKey"), file);
});
