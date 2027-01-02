// The chat in the browser (#951, lib/chat.ts): what the interface works out
// on its own – the address of a conversation or message, merging pages of
// messages, where the "Neu" line goes, which messages run on under one
// name, the badges of the sidebar, and the composer's references (people
// and pages show as "@Name" and "#Title" while typing, and go to the server
// as the tokens <@id>, <!channel> and <#page:id>). Pure: no browser or Node
// APIs, so tests/chat-client.test.ts runs it as it is.
import type { ChannelPlace, ChannelSummary, ChatMessageView } from "./chat";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// ---- Addresses ----

// #chat (the overview), #chat/<conversation>, #chat/<conversation>/<message>
// (a message's link, also of notifications: lib/chat.ts messageLink).
export type ChatPlace = { channelId: string | null; messageId: string | null };
const CHAT_HASH = new RegExp(`^chat(?:/(${UUID})(?:/(${UUID}))?)?$`, "i");
export function parseChatHash(fragment: string): ChatPlace | null {
  const match = CHAT_HASH.exec(fragment.replace(/^#/, ""));
  if (!match) return null;
  return { channelId: match[1]?.toLowerCase() ?? null, messageId: match[2]?.toLowerCase() ?? null };
}
export const chatHash = (channelId?: string | null, messageId?: string | null) =>
  channelId ? `chat/${channelId}${messageId ? `/${messageId}` : ""}` : "chat";
export const isChatPlace = (place: string | null | undefined) => !!place && parseChatHash(place) !== null;

// ---- Messages ----

// A message as the list keeps it: as the server sent it, or written here and
// on its way (`pending`, numbered after every stored one) or refused
// (`failed`, sent again with the same id – the server answers a repeat with
// the stored message).
export type ChatMessage = ChatMessageView & { pending?: boolean; failed?: boolean };
// Numbers for messages on their way: after every stored one, in the order written.
export const PENDING_SEQ = Number.MAX_SAFE_INTEGER - 1_000_000;

// The copy one has when the server says the same again: what shows it is not
// drawn anew (components/chat/chat-message.tsx).
export const kept = <T>(had: T, now: T): T => (had === now || JSON.stringify(had) === JSON.stringify(now) ? had : now);
export function keptMessages<M extends { id: string }>(had: readonly M[], now: readonly M[]): M[] {
  const byId = new Map(had.map((m) => [m.id, m]));
  return now.map((m) => kept(byId.get(m.id) ?? m, m));
}
// The messages of both lists, each once (the incoming copy wins), by number.
export function mergeMessages<M extends { id: string; seq: number }>(current: readonly M[], incoming: readonly M[]): M[] {
  const byId = new Map<string, M>();
  for (const m of current) byId.set(m.id, m);
  for (const m of keptMessages(current, incoming)) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
// The highest number of a stored message (what to ask for after; null: none).
export function lastStoredSeq(messages: readonly { seq: number; pending?: boolean }[]): number | null {
  let last: number | null = null;
  for (const m of messages) if (!m.pending && m.seq < PENDING_SEQ && (last === null || m.seq > last)) last = m.seq;
  return last;
}
export function firstStoredSeq(messages: readonly { seq: number; pending?: boolean }[]): number | null {
  let first: number | null = null;
  for (const m of messages) if (!m.pending && m.seq < PENDING_SEQ && (first === null || m.seq < first)) first = m.seq;
  return first;
}

// The loaded part of a conversation: its messages without a hole (those on
// their way at the end), and whether there are more before and after it. A
// linked message far back loads what is around it: then newer ones follow.
export type Loaded = { messages: ChatMessage[]; hasOlder: boolean; hasNewer: boolean };
type LoadedPage = { messages: ChatMessage[]; hasOlder?: boolean; hasNewer?: boolean };
const isStored = (m: ChatMessage) => !m.pending && !m.failed && m.seq < PENDING_SEQ;

// The page before or after a message (`from`, its number) – not when the list
// went elsewhere while the page was on its way.
export function withOlder(s: Loaded, page: LoadedPage, from: number): Loaded {
  if (firstStoredSeq(s.messages) !== from) return s;
  return { ...s, messages: mergeMessages(s.messages, page.messages), hasOlder: !!page.hasOlder };
}
export function withNewer(s: Loaded, page: LoadedPage, from: number): Loaded {
  if (!s.hasNewer || lastStoredSeq(s.messages) !== from) return s;
  return { ...s, messages: mergeMessages(s.messages, page.messages), hasNewer: !!page.hasNewer };
}
// What changed in the loaded messages (edited, deleted, a reaction); no others.
export function withChanges(s: Loaded, messages: readonly ChatMessage[]): Loaded {
  const loaded = new Set(s.messages.filter(isStored).map((m) => m.id));
  return { ...s, messages: mergeMessages(s.messages, messages.filter((m) => loaded.has(m.id))) };
}
// The latest page. It joins the loaded part only at its end: while newer
// messages are still to load, it says no more than what changed. `jump`: on
// to the newest messages all the same.
export function withLatest(s: Loaded, page: LoadedPage, jump = false): Loaded {
  if (s.hasNewer && !jump) return withChanges(s, page.messages);
  const last = lastStoredSeq(s.messages);
  const first = firstStoredSeq(page.messages);
  // More new messages than one page: the latest page alone.
  const gap = last !== null && first !== null && first > last + 1 && !!page.hasOlder;
  return {
    messages: mergeMessages(gap ? s.messages.filter((m) => !isStored(m)) : s.messages, page.messages),
    hasOlder: gap || s.hasOlder,
    hasNewer: false,
  };
}
// A conversation left and opened again: its newest messages to show at once.
const COPY_MESSAGES = 50;
export function copyOf<C extends Loaded>(s: C): C {
  const stored = s.messages.filter(isStored);
  return { ...s, messages: stored.slice(-COPY_MESSAGES), hasOlder: s.hasOlder || stored.length > COPY_MESSAGES };
}
// That copy once the server's latest page is there: the page, with what was
// written here meanwhile. The rest of the copy may have changed since or be
// gone (kept only for some days), and is loaded again while scrolling up.
export function withReopened(s: Loaded, page: LoadedPage, copy: Pick<Loaded, "messages">): Loaded {
  const last = lastStoredSeq(page.messages) ?? -1;
  const there = new Set(page.messages.map((m) => m.id));
  const copied = new Set(copy.messages.map((m) => m.id));
  return { messages: mergeMessages(s.messages.filter((m) => there.has(m.id) || !isStored(m) || (m.seq > last && !copied.has(m.id))), page.messages), hasOlder: !!page.hasOlder, hasNewer: false };
}
// Messages written or changed here. One the server has stored behind messages
// that are not loaded yet waits at the end, as those on their way do, until
// the list gets there.
export function withWritten(s: Loaded, messages: readonly ChatMessage[]): Loaded {
  const last = lastStoredSeq(s.messages);
  const placed = messages.map((m) => (s.hasNewer && isStored(m) && last !== null && m.seq > last ? { ...m, seq: s.messages.find((x) => x.id === m.id)?.seq ?? PENDING_SEQ } : m));
  return { ...s, messages: mergeMessages(s.messages, placed) };
}

// Counts as unread as lib/chat.ts does: in the conversation itself (a reply
// only when also sent there), not deleted, not one's own.
const countsAsUnread = (m: Pick<ChatMessageView, "deleted" | "author" | "threadId" | "alsoChannel">, me: string) =>
  !m.deleted && m.author?.id !== me && (!m.threadId || m.alsoChannel);
// Where the "Neu" line goes: above the message `at`, the oldest of the
// `unread` newest that count (null: nothing unread). `left`: how many more
// are unread further back than what is loaded.
export type UnreadLine = { at: string | null; left: number };
export function unreadLine(messages: readonly ChatMessage[], unread: number, me: string): UnreadLine {
  const line: UnreadLine = { at: null, left: Math.max(0, unread) };
  for (let i = messages.length - 1; i >= 0 && line.left > 0; i--) {
    const m = messages[i];
    if (m.pending || !countsAsUnread(m, me)) continue;
    line.at = m.id;
    line.left--;
  }
  return line;
}
// The line once older messages have come: on above those still unread (the
// same object when it stays).
export function unreadLineOlder(line: UnreadLine, messages: readonly ChatMessage[], me: string): UnreadLine {
  if (!line.left || !line.at) return line;
  const from = messages.findIndex((m) => m.id === line.at);
  const older = unreadLine(messages.slice(0, Math.max(0, from)), line.left, me);
  return older.at ? older : line;
}

// How many messages of others came after `seq` (those below, while one reads
// further up).
export const countSince = (messages: readonly ChatMessage[], seq: number, me: string) => messages.filter((m) => !m.pending && m.seq > seq && m.seq < PENDING_SEQ && countsAsUnread(m, me)).length;

// A day as the list's separators name it (local time).
export function dayKey(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// Free space above the "Neu" line.
const LINE_ROOM = 8;
/**
 * How far the list of messages (`box`) scrolls to bring one into view: with
 * the "Neu" line to its top edge, or a linked message to its middle. Only the
 * list moves: scrollIntoView() on the message left the line above it outside
 * and could push the frames around the list, and the header with them.
 */
export function scrollToMessage(
  box: { top: number; height: number },
  message: { top: number; height: number },
  line: { top: number } | null,
  middle: boolean,
): number {
  if (middle && message.height < box.height) return message.top - box.top - (box.height - message.height) / 2;
  return (line ? line.top - LINE_ROOM : message.top) - box.top;
}
// Messages of one person within this time run on under one name.
export const RUN_ON_MS = 5 * 60_000;
export function runsOn(previous: ChatMessage | undefined, m: ChatMessage) {
  if (!previous || previous.deleted || m.deleted || !m.author || previous.author?.id !== m.author.id) return false;
  if (dayKey(previous.createdAt) !== dayKey(m.createdAt)) return false;
  // A thread's reply sent to the channel too stands on its own.
  if (m.threadId || previous.threadId) return false;
  return m.createdAt - previous.createdAt < RUN_ON_MS;
}

// What to mark as read: the newest stored message, if beyond what was sent.
export function readMark(messages: readonly { seq: number; pending?: boolean }[], sent: number): number | null {
  const last = lastStoredSeq(messages);
  return last !== null && last > sent ? last : null;
}

// ---- Conversations ----

// A conversation's name: "Allgemein" for a space's general channel, a
// channel's name, the other people of a direct conversation.
// An encrypted channel's name (schema 171) comes through `decrypt` once the
// space's key is open, `locked` until then.
export function conversationTitle(
  c: Pick<ChannelSummary, "kind" | "general" | "name" | "members"> & { nameCipher?: string | null },
  me: string,
  words: { general: string; self: string; locked?: string; decrypt?: (cipher: string) => string | undefined },
): string {
  if (c.kind === "direct") {
    const others = (c.members ?? []).filter((m) => m.id !== me).map((m) => m.name);
    return others.length ? others.join(", ") : words.self;
  }
  if (c.general) return words.general;
  if (c.nameCipher) return words.decrypt?.(c.nameCipher) ?? words.locked ?? "";
  return c.name || "";
}

// Muted for good, or until a time that has not come yet ("1 Stunde", "Bis
// morgen"): for the unread numbers both are the same, as on the server
// (lib/chat.ts levelsOf, unreadConversations).
export const mutedNow = (c: { notify?: string; mutedUntil?: number | null }, now = Date.now()) => c.notify === "muted" || (c.mutedUntil ?? 0) > now;
// When the next of these conversations is no longer muted, null: none is
// muted until a time (the sidebar's numbers come back then by themselves,
// components/chat/chat-store.ts).
export function nextUnmute(list: readonly { mutedUntil?: number | null }[], now = Date.now()): number | null {
  const times = list.map((c) => c.mutedUntil ?? 0).filter((until) => until > now);
  return times.length ? Math.min(...times) : null;
}

// What a conversation's row in the sidebar shows: a number (mentions; for
// direct conversations and channels set to "all" every unread message),
// else a dot for unread messages that do not notify. Muted: nothing.
export type ChatBadge = { count: number; dot: boolean; strong: boolean };
type BadgeOf = Pick<ChannelSummary, "kind" | "unread" | "mentions" | "notify" | "archived"> & { joined?: boolean; mutedUntil?: number | null };
export function badgeOf(c: BadgeOf, now = Date.now()): ChatBadge {
  if (mutedNow(c, now)) return { count: 0, dot: false, strong: false };
  // A public channel one left, or an archived one: only personal mentions count.
  if (c.joined === false || c.archived) return { count: c.mentions, dot: false, strong: false };
  if (c.kind === "direct" || c.notify === "all") return { count: c.unread, dot: false, strong: c.kind === "direct" || c.mentions > 0 };
  return { count: c.mentions, dot: c.unread > 0 && c.mentions === 0, strong: c.mentions > 0 };
}
// The sidebar section's own badge: the numbers of all conversations.
export function chatBadgeTotal(list: readonly BadgeOf[], now = Date.now()) {
  let count = 0,
    dot = false;
  for (const c of list) {
    const b = badgeOf(c, now);
    count += b.count;
    dot ||= b.dot;
  }
  return { count, dot };
}
// At most this many conversations are asked for by id (GET /api/chat/channels).
export const CHANNELS_ASKED = 50;
// Read marks only go up: an answer that knows less than what was read here
// was on its way before that, and does not bring the count back.
type Listed = Pick<ChannelSummary, "id" | "kind" | "lastSeq" | "readSeq" | "unread" | "mentions">;
const readHere = <C extends Listed>(had: C | undefined, now: C): C => (had && had.readSeq > now.readSeq && had.readSeq >= now.lastSeq ? { ...now, readSeq: had.readSeq, unread: 0, mentions: 0 } : now);
// The list with the conversations asked for by id (`part`) in their place,
// without those the person no longer reads, and `also`: the ids of others
// that changed meanwhile, or that are new here, still to be asked for.
// Without `order` it is the whole list.
export function withConversations<C extends Listed, L extends { channels: C[]; direct: C[] }>(list: L | null, part: L & { order?: ChannelPlace[] }): { list: L; also: string[] } {
  const all = [...part.channels, ...part.direct];
  const { order = all.map((c): ChannelPlace => [c.id, c.lastSeq, c.readSeq]), ...rest } = part;
  const fresh = new Map(all.map((c) => [c.id, c]));
  const known = new Map([...(list?.channels ?? []), ...(list?.direct ?? [])].map((c) => [c.id, c]));
  const shown: C[] = [];
  const also: string[] = [];
  for (const [id, lastSeq, readSeq] of order) {
    const had = known.get(id),
      now = fresh.get(id);
    const c = now ? readHere(had, now) : had;
    if (c) shown.push(c);
    if (!c || (now ? !!had && had.readSeq > c.readSeq : c.lastSeq !== lastSeq || c.readSeq !== readSeq)) also.push(id);
  }
  return { list: { ...list!, ...rest, channels: shown.filter((c) => c.kind !== "direct"), direct: shown.filter((c) => c.kind === "direct") }, also };
}

// ---- References in the text ----

const TOKEN = new RegExp(`<@(${UUID})>|<!channel>|<#page:(${UUID})(?:/(${UUID}))?>`, "gi");
export type TokenPart =
  | { kind: "text"; text: string }
  | { kind: "user"; id: string }
  | { kind: "channel" }
  | { kind: "page"; id: string; rowId: string | null };

// The people a text mentions and whether it mentions @channel – for an
// encrypted message, whose text the server cannot read (lib/chat.ts).
export function mentionsOf(text: string): { people: string[]; channel: boolean } {
  const people = new Set<string>();
  let channel = false;
  for (const m of text.matchAll(TOKEN)) {
    if (m[1]) people.add(m[1].toLowerCase());
    else if (!m[2]) channel = true;
  }
  return { people: [...people].slice(0, 50), channel };
}

// Markdown is read with the references out of the way: each becomes a
// character of the Private Use Area pair around its number, which no
// Markdown rule touches, and is put back when the text is drawn.
const OPEN = "",
  CLOSE = "";
export function protectTokens(text: string): { text: string; tokens: TokenPart[] } {
  const tokens: TokenPart[] = [];
  const out = text.replace(/[]/g, "").replace(TOKEN, (_, user?: string, page?: string, row?: string) => {
    tokens.push(user ? { kind: "user", id: user.toLowerCase() } : page ? { kind: "page", id: page.toLowerCase(), rowId: row?.toLowerCase() ?? null } : { kind: "channel" });
    return `${OPEN}${tokens.length - 1}${CLOSE}`;
  });
  return { text: out, tokens };
}
export function restoreTokens(text: string, tokens: readonly TokenPart[]): TokenPart[] {
  const parts: TokenPart[] = [];
  let last = 0;
  for (const m of text.matchAll(/(\d+)/g)) {
    if (m.index! > last) parts.push({ kind: "text", text: text.slice(last, m.index) });
    const token = tokens[Number(m[1])];
    if (token) parts.push(token);
    last = m.index! + m[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

// ---- The composer ----

// A reference typed in the composer: how it reads there and its token.
export type ComposerRef = { label: string; token: string };
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// (Combining marks too: a Devanagari vowel sign is inside a word, #1251.)
const WORD = /[\p{L}\p{M}\p{N}_]/u;
// The text for the server: every reference label (the longest first) as its
// token, where it stands as a word of its own.
export function toTokens(text: string, refs: readonly ComposerRef[]): string {
  const labels = [...new Map(refs.filter((r) => r.label.length > 1).map((r) => [r.label, r.token])).entries()].sort((a, b) => b[0].length - a[0].length);
  if (!labels.length) return text;
  const byLabel = new Map(labels);
  const pattern = new RegExp(labels.map(([label]) => escapeRegExp(label)).join("|"), "g");
  return text.replace(pattern, (label: string, offset: number, whole: string) => {
    const before = offset > 0 ? whole[offset - 1] : "";
    const after = whole[offset + label.length] ?? "";
    if ((before && WORD.test(before)) || (after && WORD.test(after))) return label;
    return byLabel.get(label) ?? label;
  });
}
// A stored text for editing: tokens as labels, with the references to turn
// them back. A person or page the reader does not know keeps its token, so
// an edit never drops it.
export function toComposer(
  text: string,
  refs: { users: Record<string, string | null>; pages: Record<string, { title: string } | null> },
  words: { untitled: string },
): { text: string; refs: ComposerRef[] } {
  const out: ComposerRef[] = [];
  const shown = text.replace(TOKEN, (token: string, user?: string, page?: string) => {
    if (user) {
      const name = refs.users[user.toLowerCase()];
      if (!name) return token;
      out.push({ label: `@${name}`, token });
      return `@${name}`;
    }
    if (page) {
      const found = refs.pages[page.toLowerCase()];
      if (!found) return token;
      const label = `#${found.title || words.untitled}`;
      out.push({ label, token });
      return label;
    }
    out.push({ label: "@channel", token: "<!channel>" });
    return "@channel";
  });
  return { text: shown, refs: out };
}
// The references still in the text (the others were deleted by hand).
export const refsIn = (text: string, refs: readonly ComposerRef[]) => refs.filter((r) => text.includes(r.label));

// "@" and "#" open the pickers of people and pages: right after the start,
// a space or an opening bracket, with what was typed after it (one space
// allowed, for "Anna Mü"). "# " (a heading) opens nothing.
export type Trigger = { kind: "@" | "#"; query: string; start: number };
export function triggerAt(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const match = /(^|[\s(])([@#])([^\s@#<>]{1,40}(?: [^\s@#<>]{0,40})?|)$/u.exec(before);
  if (!match) return null;
  return { kind: match[2] as "@" | "#", query: match[3], start: match.index + match[1].length };
}
// The text with the picked label in place of the trigger and what was typed.
export function applyChoice(text: string, trigger: Trigger, caret: number, label: string): { text: string; caret: number } {
  const insert = `${label} `;
  return { text: text.slice(0, trigger.start) + insert + text.slice(caret), caret: trigger.start + insert.length };
}
// Bold, italic and code around the selection (or an empty pair at the caret).
export function wrapSelection(text: string, start: number, end: number, marker: string): { text: string; start: number; end: number } {
  const selected = text.slice(start, end);
  if (selected.startsWith(marker) && selected.endsWith(marker) && selected.length >= 2 * marker.length) {
    const inner = selected.slice(marker.length, selected.length - marker.length);
    return { text: text.slice(0, start) + inner + text.slice(end), start, end: start + inner.length };
  }
  return { text: `${text.slice(0, start)}${marker}${selected}${marker}${text.slice(end)}`, start: start + marker.length, end: end + marker.length };
}
// People matching what was typed after "@" (by any part of the name), at most `limit`.
export function matchPeople<P extends { id: string; name: string }>(people: readonly P[], query: string, limit = 8): P[] {
  const q = query.trim().toLocaleLowerCase();
  const scored = people
    .map((p) => {
      const name = p.name.toLocaleLowerCase();
      const at = name.indexOf(q);
      return { p, score: !q ? 1 : at === 0 ? 0 : at > 0 && /\s/.test(name[at - 1]) ? 1 : at > 0 ? 2 : -1 };
    })
    .filter((s) => s.score >= 0)
    .sort((a, b) => a.score - b.score || a.p.name.localeCompare(b.p.name));
  return scored.slice(0, limit).map((s) => s.p);
}
