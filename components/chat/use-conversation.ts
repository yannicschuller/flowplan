"use client";
// A conversation's messages in the open view (#951): the latest page, or the
// messages around a linked one, older pages while scrolling up and newer ones
// while scrolling down (by message number), what is new or changed after the
// live signal names the conversation, and messages written here shown at once
// (pending) until the server's copy replaces them. A conversation one was in
// a moment ago shows as it stood then until the answer is here.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../ui";
import { CHAT_CHANGED_EVENT } from "../use-workspace-signals";
import { forgetConversation, keepConversation, keptConversation } from "@/lib/chat-kept";
import { copyOf, firstStoredSeq, kept, keptMessages, lastStoredSeq, mergeMessages, unreadLine, withChanges, withLatest, withNewer, withOlder, withReopened, withWritten, type ChatMessage } from "@/lib/chat-client";
import type { ChannelSummary } from "@/lib/chat";
import type { ChatRefs } from "./chat-text";

type Page = { channel: ChannelSummary; messages: ChatMessage[]; refs: ChatRefs; hasOlder?: boolean; hasNewer?: boolean; pinned?: string[] };
export type Conversation = {
  channel: ChannelSummary | null;
  messages: ChatMessage[];
  refs: ChatRefs;
  hasOlder: boolean;
  hasNewer: boolean;
  // How many requests for older messages are answered, in vain too: what
  // waits for them can tell their drawing from another one.
  olderAnswers: number;
  error: unknown;
  loaded: boolean;
  // false: as it stood when one left it, until the server has answered.
  fresh: boolean;
  pinned: string[];
};
const mergeRefs = (a: ChatRefs, b: ChatRefs): ChatRefs => kept(a, { users: { ...a.users, ...b.users }, pages: { ...a.pages, ...b.pages } });
// The conversation as the server says now, with the members one has while
// they are the same.
const channelNow = (had: ChannelSummary | null, now: ChannelSummary): ChannelSummary => (had?.members && now.members ? { ...now, members: kept(had.members, now.members) } : now);
const EMPTY: Conversation = { channel: null, messages: [], refs: { users: {}, pages: {} }, hasOlder: false, hasNewer: false, olderAnswers: 0, error: null, loaded: false, fresh: false, pinned: [] };

async function fetchPage(channelId: string, params: Record<string, string>, signal?: AbortSignal): Promise<Page> {
  return await api<Page>(`/api/chat/messages?${new URLSearchParams({ channel: channelId, ...params })}`, undefined, undefined, signal);
}
// A request that does not answer holds up the next one at most this long.
const CATCH_UP_MS = 20_000;
// A conversation already shown asks again after this long without an answer.
const AGAIN_MS = 4_000;
// Deleted, or closed to this person meanwhile: nothing of it stays.
const closed = (error: unknown) => error instanceof ApiError && (error.status === 403 || error.status === 404);

// The latest page, and with more unread than it holds the ones before it: the
// conversation opens at the first unread message. Up to FIRST_PAGES more
// requests; further back they come while scrolling up.
const FIRST_PAGES = 2;
async function fetchLatest(channelId: string, me: string): Promise<Page> {
  let page = await fetchPage(channelId, { limit: "50" });
  for (let i = 0; i < FIRST_PAGES && page.hasOlder && unreadLine(page.messages, page.channel.unread, me).left; i++) {
    const first = firstStoredSeq(page.messages);
    // Without an answer: what is there is shown, the rest comes while scrolling.
    const older = first === null ? null : await fetchPage(channelId, { before: String(first), limit: "100" }).catch(() => null);
    if (!older) break;
    page = { ...page, messages: [...older.messages, ...page.messages], refs: mergeRefs(older.refs, page.refs), hasOlder: older.hasOlder };
  }
  return page;
}

// `me`: whose unread messages count, and whose conversations are kept for going
// back to them.
export function useConversation(channelId: string, around: number | null, me: string) {
  const [state, setState] = useState<Conversation>(() => (around === null && keptConversation<Conversation>(me, channelId)) || EMPTY);
  const current = useRef(state);
  current.current = state;
  const busyOlder = useRef(false);
  const busyNewer = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    let again: number | undefined;
    const copy = (around === null && keptConversation<Conversation>(me, channelId)) || null;
    setState(copy ?? EMPTY);
    // -1: the place of a linked message is still being looked up.
    if (around === -1) return;
    const ask = () => void (around !== null ? fetchPage(channelId, { before: String(around + 25), limit: "50" }) : fetchLatest(channelId, me))
      .then((page) => {
        if (!alive) return;
        if (copy) return setState((s) => ({ ...s, ...withReopened(s, page, copy), channel: channelNow(s.channel, page.channel), refs: mergeRefs(s.refs, page.refs), fresh: true, pinned: page.pinned ?? [] }));
        // Around a message far back: the rest up to now comes while scrolling down.
        const last = lastStoredSeq(page.messages);
        const hasNewer = around !== null && last !== null && page.channel.lastSeq > last;
        setState({ channel: page.channel, messages: page.messages, refs: page.refs, hasOlder: !!page.hasOlder, hasNewer, olderAnswers: 0, error: null, loaded: true, fresh: true, pinned: page.pinned ?? [] });
      })
      .catch((error) => {
        if (closed(error)) forgetConversation(channelId);
        if (!alive) return;
        // The copy stays in view without a connection.
        if (copy && !closed(error)) again = window.setTimeout(ask, AGAIN_MS);
        else setState({ ...EMPTY, error, loaded: true, fresh: true });
      });
    ask();
    return () => {
      alive = false;
      window.clearTimeout(again);
      const s = current.current;
      if (s.loaded && s.fresh && !s.error && !s.hasNewer) keepConversation(me, channelId, { ...copyOf(s), olderAnswers: 0, fresh: false });
    };
  }, [channelId, around, attempt, me]);

  // What is new and what changed in the loaded window.
  const missed = useRef(false);
  const look = useCallback(async () => {
    const before = current.current;
    // Said again once the answer on its way is here: it may be older than this.
    if (!before.loaded || !before.fresh) return void (missed.current = true);
    if (before.error) return;
    const loaded = before.messages.filter((m) => !m.pending).length;
    // Not at the newest messages yet: only what changed in the loaded ones.
    const until = before.hasNewer ? lastStoredSeq(before.messages) : null;
    const page = await fetchPage(channelId, { limit: String(Math.min(100, Math.max(50, loaded))), ...(until !== null ? { before: String(until + 1) } : {}) }, AbortSignal.timeout(CATCH_UP_MS)).catch((error) => {
      if (!closed(error)) return null;
      forgetConversation(channelId);
      setState({ ...EMPTY, error, loaded: true, fresh: true });
    });
    if (!page) return;
    setState((s) => ({
      ...s,
      ...(until !== null ? withChanges(s, page.messages) : withLatest(s, page)),
      channel: channelNow(s.channel, page.channel),
      refs: mergeRefs(s.refs, page.refs),
      pinned: page.pinned ?? s.pinned,
    }));
  }, [channelId]);
  // One request at a time – two answers could overtake each other – and one
  // more for everything that changed meanwhile.
  const looking = useRef<Promise<void> | null>(null);
  const lookAgain = useRef(false);
  const catchUp = useCallback(() => {
    lookAgain.current = true;
    return (looking.current ??= (async () => {
      try {
        while (lookAgain.current) {
          lookAgain.current = false;
          await look();
        }
      } finally {
        looking.current = null;
      }
    })());
  }, [look]);
  useEffect(() => {
    if (!state.fresh || !missed.current) return;
    missed.current = false;
    void catchUp();
  }, [state.fresh, catchUp]);
  // At the newest messages: also what came in while the last page was on its way.
  const behind = useRef(false);
  useEffect(() => {
    if (behind.current && !state.hasNewer) void catchUp();
    behind.current = state.hasNewer;
  }, [state.hasNewer, catchUp]);

  useEffect(() => {
    const changed = (e: Event) => {
      const ids = (e as CustomEvent<string[] | null>).detail;
      if (!ids?.length || ids.includes(channelId)) void catchUp();
    };
    window.addEventListener(CHAT_CHANGED_EVENT, changed);
    return () => window.removeEventListener(CHAT_CHANGED_EVENT, changed);
  }, [channelId, catchUp]);

  // Whether older messages are on their way now.
  const loadOlder = useCallback(() => {
    if (busyOlder.current) return true;
    const s = current.current;
    const first = firstStoredSeq(s.messages);
    if (!s.fresh || !s.hasOlder || first === null) return false;
    busyOlder.current = true;
    void fetchPage(channelId, { before: String(first), limit: "50" })
      // Without an answer: tried again with the next scroll.
      .catch(() => null)
      .then((page) => {
        busyOlder.current = false;
        setState((x) => ({ ...x, ...(page && { ...withOlder(x, page, first), refs: mergeRefs(x.refs, page.refs) }), olderAnswers: x.olderAnswers + 1 }));
      });
    return true;
  }, [channelId]);
  const loadNewer = useCallback(async () => {
    const s = current.current;
    const last = lastStoredSeq(s.messages);
    if (busyNewer.current || !s.hasNewer || last === null) return;
    busyNewer.current = true;
    try {
      const page = await fetchPage(channelId, { after: String(last), limit: "50" });
      setState((x) => ({ ...x, ...withNewer(x, page, last), channel: channelNow(x.channel, page.channel), refs: mergeRefs(x.refs, page.refs) }));
    } catch {
      // Tried again with the next scroll.
    } finally {
      busyNewer.current = false;
    }
  }, [channelId]);
  // From further back to the newest messages at once; false: they could not be loaded.
  const toLatest = useCallback(async () => {
    const page = await fetchPage(channelId, { limit: "50" }).catch(() => null);
    if (page) setState((s) => ({ ...s, ...withLatest(s, page, true), channel: channelNow(s.channel, page.channel), refs: mergeRefs(s.refs, page.refs), pinned: page.pinned ?? s.pinned }));
    return !!page;
  }, [channelId]);

  const put = useCallback((messages: ChatMessage[]) => setState((s) => ({ ...s, ...withWritten(s, messages) })), []);
  const drop = useCallback((id: string) => setState((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== id) })), []);
  const setChannel = useCallback((patch: Partial<ChannelSummary>) => setState((s) => (s.channel ? { ...s, channel: { ...s.channel, ...patch } } : s)), []);
  const setPinned = useCallback((pinned: string[]) => setState((s) => ({ ...s, pinned })), []);
  return { ...state, retry, catchUp, loadOlder, loadNewer, toLatest, put, drop, setChannel, setPinned };
}

// A thread: the message and all its replies, fetched again on the signal.
export function useThread(channelId: string | null, messageId: string | null) {
  const [state, setState] = useState<{ parent: ChatMessage | null; replies: ChatMessage[]; refs: ChatRefs; error: unknown }>({ parent: null, replies: [], refs: { users: {}, pages: {} }, error: null });
  const load = useCallback(async () => {
    if (!messageId) return;
    try {
      const data = await api<{ parent: ChatMessage; replies: ChatMessage[]; refs: ChatRefs }>(`/api/chat/thread?message=${messageId}`);
      setState((s) => ({
        parent: kept(s.parent ?? data.parent, data.parent),
        replies: mergeMessages(s.replies.filter((r) => r.pending || r.failed), keptMessages(s.replies, data.replies)),
        refs: kept(s.refs, data.refs),
        error: null,
      }));
    } catch (e) {
      setState((s) => ({ ...s, error: e }));
    }
  }, [messageId]);
  useEffect(() => {
    setState({ parent: null, replies: [], refs: { users: {}, pages: {} }, error: null });
    void load();
  }, [load]);
  useEffect(() => {
    const changed = (e: Event) => {
      const ids = (e as CustomEvent<string[] | null>).detail;
      if (!ids?.length || (channelId && ids.includes(channelId))) void load();
    };
    window.addEventListener(CHAT_CHANGED_EVENT, changed);
    return () => window.removeEventListener(CHAT_CHANGED_EVENT, changed);
  }, [channelId, load]);
  const put = useCallback((replies: ChatMessage[]) => setState((s) => ({ ...s, replies: mergeMessages(s.replies, replies) })), []);
  const drop = useCallback((id: string) => setState((s) => ({ ...s, replies: s.replies.filter((r) => r.id !== id) })), []);
  return { ...state, reload: load, put, drop };
}
