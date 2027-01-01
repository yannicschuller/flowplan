// The chat's browser logic (#951, lib/chat-client.ts): addresses, merging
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
  countSince,
  matchPeople,
  mentionsOf,
  mergeMessages,
  mutedNow,
  nextUnmute,
  parseChatHash,
  protectTokens,
  readMark,
  restoreTokens,
  runsOn,
  scrollToMessage,
  toComposer,
  toTokens,
  triggerAt,
  withConversations,
  withLatest,
  withNewer,
  withOlder,
  withReopened,
  withWritten,
  wrapSelection,
  type ChatMessage,
  unreadLine,
  unreadLineOlder,
} from "../lib/chat-client";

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

// The part of a conversation around a linked message far back: without a hole
// up to the newest message, whatever comes in on the way there.
test("a part further back takes only the pages next to it until the newest messages are there", () => {
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => msg(from + i));
  const seqs = (s: { messages: ChatMessage[] }) => s.messages.map((m) => m.seq);
  const part = { messages: range(11, 60), hasOlder: true, hasNewer: true };
  // The latest page (a live signal) says only what changed; the linked message stays.
  const signal = withLatest(part, { messages: [{ ...msg(60), text: "edited" }, ...range(151, 200)], hasOlder: true });
  assert.deepEqual(seqs(signal), seqs(part));
  assert.equal(signal.messages.at(-1)!.text, "edited");
  assert.equal(signal.hasNewer, true);
  // Down to the newest, page by page.
  const next = withNewer(part, { messages: range(61, 110), hasNewer: true }, 60);
  assert.deepEqual([next.messages.length, next.hasNewer], [100, true]);
  assert.equal(withNewer(next, { messages: range(61, 110), hasNewer: true }, 60), next, "an answer for a place left since");
  const end = withNewer(next, { messages: range(111, 120), hasNewer: false }, 110);
  assert.deepEqual(seqs(end), seqs({ messages: range(11, 120) }));
  assert.equal(end.hasNewer, false);
  // From there on the latest page joins on, as ever.
  assert.equal(withLatest(end, { messages: range(80, 121), hasOlder: true }).messages.at(-1)!.seq, 121);
  assert.deepEqual(seqs(withLatest(end, { messages: range(200, 249), hasOlder: true })), seqs({ messages: range(200, 249) }));
});

test("a message written from further back stands at the end, and never hides those before it", () => {
  const part = { messages: [msg(1), msg(2)], hasOlder: false, hasNewer: true };
  const pending = msg(PENDING_SEQ + 1, { id: "mine", pending: true });
  const stored = msg(90, { id: "mine" });
  const sent = withWritten(withWritten(part, [pending]), [stored]);
  assert.deepEqual(sent.messages.map((m) => m.id), ["m1", "m2", "mine"]);
  assert.equal(!!sent.messages[2].pending, false);
  // The next page is still the one after message 2, not after one's own.
  const next = withNewer(sent, { messages: [msg(3), msg(4)], hasNewer: true }, 2);
  assert.deepEqual(next.messages.map((m) => m.id), ["m1", "m2", "m3", "m4", "mine"]);
  // On to the newest messages: the latest page alone, with it in its place.
  const latest = { messages: [msg(88), msg(89), stored], hasOlder: true };
  const there = withLatest(sent, latest, true);
  assert.deepEqual([there.messages.map((m) => m.seq), there.hasNewer, there.hasOlder], [[88, 89, 90], false, true]);
  // The page was read before the message was stored: it stays all the same.
  assert.deepEqual(withLatest(withWritten(part, [pending]), { messages: [msg(88), msg(89)], hasOlder: true }, true).messages.map((m) => m.id), ["m88", "m89", "mine"]);
  // An older page asked for before the jump is not put in front of it.
  assert.equal(withOlder(there, { messages: [msg(0)] }, 1), there);
});

test("the Neu line goes above the oldest of the unread messages that count", () => {
  const list = [msg(1), msg(2, { author: { id: B, name: "Ben" } }), msg(3), msg(4, { deleted: true }), msg(5), msg(6, { threadId: "x" })];
  assert.deepEqual(unreadLine(list, 2, B), { at: "m3", left: 0 });
  assert.deepEqual(unreadLine(list, 0, B), { at: null, left: 0 });
  // More unread than loaded: the oldest that counts, the rest still to come.
  assert.deepEqual(unreadLine(list, 10, B), { at: "m1", left: 7 });
});

test("with more unread than loaded the Neu line moves up as older messages come", () => {
  const all = Array.from({ length: 60 }, (_, i) => msg(i + 1));
  const opened = unreadLine(all.slice(10), 58, B);
  assert.deepEqual(opened, { at: "m11", left: 8 });
  assert.deepEqual(unreadLineOlder(opened, all, B), { at: "m3", left: 0 });
  // In steps too, and not moved by newer messages or one deleted below it.
  const step = unreadLineOlder(opened, all.slice(6), B);
  assert.deepEqual(step, { at: "m7", left: 4 });
  const there = unreadLineOlder(step, all, B);
  assert.equal(there.at, "m3");
  assert.equal(unreadLineOlder(there, [...all.map((m) => (m.id === "m40" ? { ...m, deleted: true } : m)), msg(61)], B), there);
  // Nothing older yet, or another part of the conversation loaded.
  assert.equal(unreadLineOlder(opened, all.slice(10), B), opened);
  assert.equal(unreadLineOlder(opened, all.slice(40), B), opened);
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

test("badges: muted until a time is muted until then, mentions included (#2099)", () => {
  const now = 1_000_000;
  const direct = { kind: "direct" as const, unread: 5, mentions: 1, notify: "all" as const, archived: false, mutedUntil: now + 1 };
  const none = { count: 0, dot: false, strong: false };
  assert.deepEqual(badgeOf(direct, now), none);
  assert.deepEqual(badgeOf({ ...direct, kind: "channel", notify: "mentions" }, now), none, "no number for a mention and no dot, as for 'muted'");
  assert.deepEqual(badgeOf({ ...direct, kind: "channel", notify: "mentions", mentions: 0 }, now), none);
  assert.deepEqual(badgeOf({ ...direct, kind: "channel", joined: false }, now), none, "a channel one left");
  // The time is over: as before.
  assert.deepEqual(badgeOf(direct, now + 1), { count: 5, dot: false, strong: true });
  const other = { ...direct, unread: 2, mutedUntil: null };
  assert.deepEqual(chatBadgeTotal([direct, other], now), { count: 2, dot: false });
  assert.deepEqual(chatBadgeTotal([direct, other], now + 1), { count: 7, dot: false });
  assert.equal(mutedNow({ notify: "muted" }, now), true);
  // When the lists are drawn again: at the next time that is not over.
  assert.equal(nextUnmute([other, { mutedUntil: now - 1 }, { mutedUntil: now }], now), null);
  assert.equal(nextUnmute([{ mutedUntil: now + 9 }, direct, other], now), now + 1);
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
  const app = readFileSync(join(root, "components/workspace-app.tsx"), "utf8");
  // Only through next/dynamic (the store is the one small static part).
  assert.doesNotMatch(app, /^import (?!type )[^\n]*from "\.\/chat\/chat-(view|nav|conversation|composer|message|dialogs)"/m);
  assert.match(app, /dynamic\(\(\) => loadView\(\(\) => import\("\.\/chat\/chat-view"\)\)/);
  for (const file of readdirSync(join(root, "components/chat"))) {
    const source = readFileSync(join(root, "components/chat", file), "utf8");
    assert.doesNotMatch(source, /\bstyle=\{/, `${file}: no style attributes (CSP)`);
    assert.doesNotMatch(source, /dangerouslySetInnerHTML/, `${file}: never HTML`);
  }
});

test("opening with unread messages: the \"Neu\" line is in the picture, and only the list scrolls", () => {
  const box = { top: 100, height: 600 };
  // The line stands above its message: it comes to the top with a little room.
  assert.equal(scrollToMessage(box, { top: 1130, height: 40 }, { top: 1108 }, false), 1000);
  // Without a line the message itself, a linked one in the middle.
  assert.equal(scrollToMessage(box, { top: 1100, height: 40 }, null, false), 1000);
  assert.equal(scrollToMessage(box, { top: 1100, height: 40 }, null, true), 720);
  // One taller than the list starts at its top.
  assert.equal(scrollToMessage(box, { top: 1100, height: 900 }, null, true), 1000);
  // scrollIntoView() also moves the frames around the list.
  assert.doesNotMatch(readFileSync(join(import.meta.dirname, "../components/chat/chat-conversation.tsx"), "utf8"), /scrollIntoView\(/);
});

test("while reading further up, the messages of others below are counted", () => {
  const message = (seq: number, author: string, more: Partial<ChatMessage> = {}) => ({ id: String(seq), seq, author: { id: author, name: author }, deleted: false, threadId: null, alsoChannel: false, ...more }) as ChatMessage;
  const list = [message(1, "du"), message(2, "du"), message(3, "ich"), message(4, "du", { deleted: true }), message(5, "du", { threadId: "1" }), message(6, "du", { threadId: "1", alsoChannel: true }), message(PENDING_SEQ + 1, "ich", { pending: true })];
  assert.equal(countSince(list, 1, "ich"), 2);
  assert.equal(countSince(list, 6, "ich"), 0);
});

test("conversations asked for by id go into the list in the server's order, and what else changed is named", () => {
  const c = (id: string, lastSeq = 1, readSeq = 1, kind = "channel") => ({ id, kind: kind as "channel" | "direct", lastSeq, readSeq, unread: lastSeq - readSeq, mentions: 0 });
  const list = { enabled: true, channels: [c("a"), c("b"), c("gone")], direct: [c("x", 1, 1, "direct"), c("y", 1, 1, "direct")] };
  // y has a new message and comes first; a is as it was; b was read elsewhere; n is new here.
  const part = { enabled: true, channels: [], direct: [c("y", 2, 1, "direct")], order: [["a", 1, 1], ["n", 0, 0], ["b", 1, 0], ["y", 2, 1], ["x", 1, 1]] as [string, number, number][] };
  const merged = withConversations(list, part);
  assert.deepEqual(merged.list.channels.map((x) => x.id), ["a", "b"]);
  assert.deepEqual(merged.list.direct, [c("y", 2, 1, "direct"), c("x", 1, 1, "direct")]);
  assert.equal(merged.list.channels[0], list.channels[0], "unchanged ones stay the same object");
  assert.deepEqual(merged.also, ["n", "b"]);
  assert.ok(!("order" in merged.list));
});

test("read here while the answer was on its way: the count does not come back", () => {
  const c = (lastSeq: number, readSeq: number, unread = lastSeq - readSeq) => ({ id: "a", kind: "channel" as const, lastSeq, readSeq, unread, mentions: unread });
  const answer = (now: ReturnType<typeof c>) => ({ channels: [now], direct: [], order: [["a", now.lastSeq, now.readSeq]] as [string, number, number][] });
  // Read up to 5 here, the server did not know yet.
  const read = withConversations({ channels: [c(5, 5)], direct: [] }, answer(c(5, 4)));
  assert.deepEqual([read.list.channels, read.also], [[c(5, 5)], []]);
  // A newer one came as well: how many are unread only the server knows, asked once more.
  const more = withConversations({ channels: [c(5, 5)], direct: [] }, answer(c(6, 4)));
  assert.deepEqual([more.list.channels, more.also], [[c(6, 4)], ["a"]]);
  assert.deepEqual(withConversations(more.list, answer(c(6, 4))).also, [], "and not for ever, should it never have heard of it");
});

test("back in a conversation: what is gone by now does not stay, what was written here meanwhile does", () => {
  const m = (seq: number) => ({ id: `m${seq}`, seq }) as ChatMessage;
  const copy = { messages: [m(1), m(2)], hasOlder: false, hasNewer: false };
  const now = { ...copy, messages: [...copy.messages, m(3)] };
  assert.deepEqual(withReopened(now, { messages: [] }, copy).messages, [m(3)]);
  assert.deepEqual(withReopened(now, { messages: [m(2)] }, copy).messages, [m(2), m(3)]);
});
