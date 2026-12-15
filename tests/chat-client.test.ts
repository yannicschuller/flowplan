// The chat's browser logic (#951, modules/chat/chat-client.ts): addresses, merging
// pages of messages, the "Neu" line, runs of one person's messages, badges
// and the composer's references – and that the chat's code loads lazily,
// with no inline styles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  PENDING_SEQ,
  applyChoice,
  badgeOf,
  chatBadgeTotal,
  chatHash,
  conversationTitle,
  firstUnread,
  matchPeople,
  mentionsOf,
  CHAT_LIMITS,
  replaceTokens,
  mergeMessages,
  parseChatHash,
  protectTokens,
  readMark,
  restoreTokens,
  runsOn,
  toComposer,
  toTokens,
  triggerAt,
  wrapSelection,
  type ChatMessage,
} from "../modules/chat/chat-client";

const A = "11111111-1111-4111-8111-111111111111",
  B = "22222222-2222-4222-8222-222222222222",
  C = "33333333-3333-4333-8333-333333333333",
  P = "44444444-4444-4444-8444-444444444444";
const msg = (seq: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${seq}`,
  channelId: C,
  seq,
  author: { id: A, name: "Anna" },
  text: `t${seq}`,
  cipher: null,
  threadId: null,
  alsoChannel: false,
  replyCount: 0,
  lastReplyAt: null,
  createdAt: 1_700_000_000_000 + seq * 60_000,
  editedAt: null,
  deleted: false,
  reactions: [],
  attachments: [],
  links: [],
  mayEdit: false,
  mayDelete: false,
  ...extra,
});

test("chat addresses: overview, conversation, message", () => {
  assert.deepEqual(parseChatHash("chat"), { channelId: null, messageId: null });
  assert.deepEqual(parseChatHash(`#chat/${C}`), { channelId: C, messageId: null });
  assert.deepEqual(parseChatHash(`chat/${C}/${A.toUpperCase()}`), { channelId: C, messageId: A });
  assert.equal(parseChatHash("chat/nope"), null);
  assert.equal(parseChatHash("inbox"), null);
  assert.equal(chatHash(), "chat");
  assert.equal(chatHash(C, A), `chat/${C}/${A}`);
});

test("pages of messages merge by id and number, the newer copy wins", () => {
  const merged = mergeMessages([msg(3), msg(1)], [msg(2), { ...msg(3), text: "edited" }]);
  assert.deepEqual(merged.map((m) => m.seq), [1, 2, 3]);
  assert.equal(merged[2].text, "edited");
  // A message on its way sorts after every stored one.
  const pending = { ...msg(0), id: "p", seq: PENDING_SEQ + 1, pending: true };
  assert.deepEqual(mergeMessages([pending], [msg(9)]).map((m) => m.id), ["m9", "p"]);
  assert.equal(readMark([msg(4), pending], 0), 4);
  assert.equal(readMark([msg(4)], 4), null);
});

test("the Neu line goes above the oldest of the unread messages that count", () => {
  const list = [msg(1), msg(2, { author: { id: B, name: "Ben" } }), msg(3), msg(4, { deleted: true }), msg(5), msg(6, { threadId: "x" })];
  assert.equal(firstUnread(list, 2, B), "m3");
  assert.equal(firstUnread(list, 0, B), null);
  // More unread than loaded: the oldest that counts.
  assert.equal(firstUnread(list, 10, B), "m1");
});

test("one person's messages run on within five minutes, not across days or threads", () => {
  assert.equal(runsOn(msg(1), msg(2)), true);
  assert.equal(runsOn(msg(1), msg(9)), false);
  assert.equal(runsOn(msg(1), msg(2, { author: { id: B, name: "Ben" } })), false);
  assert.equal(runsOn(undefined, msg(2)), false);
  assert.equal(runsOn(msg(1), msg(2, { threadId: "t", alsoChannel: true })), false);
});

test("badges: direct messages and 'all' count every message, channels mentions, muted nothing", () => {
  const base = { kind: "channel" as const, unread: 5, mentions: 0, notify: "mentions" as const, archived: false };
  assert.deepEqual(badgeOf(base), { count: 0, dot: true, strong: false });
  assert.deepEqual(badgeOf({ ...base, mentions: 2 }), { count: 2, dot: false, strong: true });
  assert.deepEqual(badgeOf({ ...base, kind: "direct", notify: "all" }), { count: 5, dot: false, strong: true });
  assert.deepEqual(badgeOf({ ...base, notify: "muted", mentions: 2 }), { count: 0, dot: false, strong: false });
  assert.deepEqual(chatBadgeTotal([base, { ...base, kind: "direct", notify: "all" }]), { count: 5, dot: true });
});

test("conversation titles", () => {
  const words = { general: "Allgemein", self: "Nur du" };
  assert.equal(conversationTitle({ kind: "channel", general: true, name: null }, A, words), "Allgemein");
  assert.equal(conversationTitle({ kind: "channel", general: false, name: "team" }, A, words), "team");
  assert.equal(
    conversationTitle({ kind: "direct", general: false, name: null, members: [{ id: A, name: "Anna" }, { id: B, name: "Ben" }] }, A, words),
    "Ben",
  );
  assert.equal(conversationTitle({ kind: "direct", general: false, name: null, members: [{ id: A, name: "Anna" }] }, A, words), "Nur du");
});

test("references: tokens in, labels while typing, tokens out", () => {
  const refs = [
    { label: "@Anna Muster", token: `<@${A}>` },
    { label: "@Anna", token: `<@${B}>` },
    { label: "#Roadmap", token: `<#page:${P}>` },
  ];
  assert.equal(toTokens("Hi @Anna Muster and @Anna, see #Roadmap.", refs), `Hi <@${A}> and <@${B}>, see <#page:${P}>.`);
  // Inside a word it stays text.
  assert.equal(toTokens("mail@Anna", refs), "mail@Anna");
  const shown = toComposer(`Hi <@${A}> <!channel> <#page:${P}> <@${C}>`, { users: { [A]: "Anna Muster" }, pages: { [P]: { title: "Roadmap" } } }, { untitled: "?" });
  assert.equal(shown.text, `Hi @Anna Muster @channel #Roadmap <@${C}>`);
  assert.equal(toTokens(shown.text, shown.refs), `Hi <@${A}> <!channel> <#page:${P}> <@${C}>`);
  assert.deepEqual(mentionsOf(`<@${A}> <@${A}> <!channel> <#page:${P}>`), { people: [A], channel: true });
});

test("one reading of the tokens: each reference once, ids in lower case, mentions capped", () => {
  const read = replaceTokens(`Hi <@${A.toUpperCase()}> <!CHANNEL> <#page:${P}/${B}> <#page:${P}> <@nobody>`, (r) => `[${r.kind}${"id" in r ? `:${r.id}` : ""}${"rowId" in r && r.rowId ? `/${r.rowId}` : ""}]`);
  assert.equal(read, `Hi [user:${A}] [channel] [page:${P}/${B}] [page:${P}] <@nobody>`);
  const many = Array.from({ length: CHAT_LIMITS.mentions + 5 }, (_, i) => `<@${String(i).padStart(8, "0")}-1111-4111-8111-111111111111>`).join(" ");
  assert.equal(mentionsOf(many).people.length, CHAT_LIMITS.mentions);
  assert.deepEqual(mentionsOf("no references"), { people: [], channel: false });
});

test("Markdown reads the text with the references set aside", () => {
  const { text, tokens } = protectTokens(`**Hi** <@${A}>, <#page:${P}/${B}>`);
  assert.ok(!text.includes("<"));
  const parts = restoreTokens(text.replace(/\*\*/g, ""), tokens);
  assert.deepEqual(parts, [
    { kind: "text", text: "Hi " },
    { kind: "user", id: A },
    { kind: "text", text: ", " },
    { kind: "page", id: P, rowId: B },
  ]);
});

test("the composer's pickers open after @ and #, not for headings", () => {
  assert.deepEqual(triggerAt("Hi @an", 6), { kind: "@", query: "an", start: 3 });
  assert.deepEqual(triggerAt("@", 1), { kind: "@", query: "", start: 0 });
  assert.deepEqual(triggerAt("see #Road", 9), { kind: "#", query: "Road", start: 4 });
  assert.deepEqual(triggerAt("@Anna Mu", 8), { kind: "@", query: "Anna Mu", start: 0 });
  assert.equal(triggerAt("# Heading", 9), null);
  assert.equal(triggerAt("mail@x", 6), null);
  assert.deepEqual(applyChoice("Hi @an!", { kind: "@", query: "an", start: 3 }, 6, "@Anna"), { text: "Hi @Anna !", caret: 9 });
  assert.deepEqual(wrapSelection("a b c", 2, 3, "**"), { text: "a **b** c", start: 4, end: 5 });
  assert.deepEqual(wrapSelection("a **b** c", 2, 7, "**"), { text: "a b c", start: 2, end: 3 });
  assert.deepEqual(
    matchPeople([{ id: "1", name: "Zoe Anders" }, { id: "2", name: "Andrea" }, { id: "3", name: "Ben" }], "and").map((p) => p.id),
    ["2", "1"],
  );
});

test("the chat's code loads with the chat only and sets no inline styles", () => {
  const root = join(import.meta.dirname, "..");
  const app = ["modules/app-shell/ui/workspace-app.tsx", "modules/app-shell/ui/lazy-views.tsx"].map((file) => readFileSync(join(root, file), "utf8")).join("\n");
  // Only through next/dynamic (the store is the one small static part).
  assert.doesNotMatch(app, /^import (?!type )[^\n]*from "@\/modules\/chat\/ui\/chat-(view|nav|conversation|composer|message|dialogs)"/m);
  assert.match(app, /dynamic\(\(\) => loadView\(\(\) => import\("@\/modules\/chat\/ui\/chat-view"\)\)/);
  for (const file of readdirSync(join(root, "modules/chat/ui"))) {
    const source = readFileSync(join(root, "modules/chat/ui", file), "utf8");
    assert.doesNotMatch(source, /\bstyle=\{/, `${file}: no style attributes (CSP)`);
    assert.doesNotMatch(source, /dangerouslySetInnerHTML/, `${file}: never HTML`);
  }
});
