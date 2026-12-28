"use client";
// A conversation's messages in the open view (#951): the latest page, older
// pages while scrolling up (by message number), what is new or changed after
// the live signal names the conversation, and messages written here shown
// at once (pending) until the server's copy replaces them.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../ui";
import { CHAT_CHANGED_EVENT } from "../use-workspace-signals";
import { firstStoredSeq, lastStoredSeq, mergeMessages, type ChatMessage } from "@/lib/chat-client";
import type { ChannelSummary } from "@/lib/chat";
import type { ChatRefs } from "./chat-text";

type Page = { channel: ChannelSummary; messages: ChatMessage[]; refs: ChatRefs; hasOlder?: boolean; hasNewer?: boolean; pinned?: string[] };
export type Conversation = {
  channel: ChannelSummary | null;
  messages: ChatMessage[];
  refs: ChatRefs;
  hasOlder: boolean;
  error: unknown;
  loaded: boolean;
  pinned: string[];
};
const mergeRefs = (a: ChatRefs, b: ChatRefs): ChatRefs => ({ users: { ...a.users, ...b.users }, pages: { ...a.pages, ...b.pages } });
const EMPTY: Conversation = { channel: null, messages: [], refs: { users: {}, pages: {} }, hasOlder: false, error: null, loaded: false, pinned: [] };

async function fetchPage(channelId: string, params: Record<string, string>): Promise<Page> {
  return await api<Page>(`/api/chat/messages?${new URLSearchParams({ channel: channelId, ...params })}`);
}

export function useConversation(channelId: string, around: number | null) {
  const [state, setState] = useState<Conversation>(EMPTY);
  const current = useRef(state);
  current.current = state;
  const busyOlder = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    setState(EMPTY);
    // -1: the place of a linked message is still being looked up.
    if (around === -1) return;
    void fetchPage(channelId, around !== null ? { before: String(around + 25), limit: "50" } : { limit: "50" })
      .then((page) => {
        if (!alive) return;
        setState({ channel: page.channel, messages: page.messages, refs: page.refs, hasOlder: !!page.hasOlder, error: null, loaded: true, pinned: page.pinned ?? [] });
        // Messages after a message far back: the rest up to now.
        if (around !== null) void catchUp();
      })
      .catch((error) => alive && setState({ ...EMPTY, error, loaded: true }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, around, attempt]);

  // What is new and what changed in the loaded window.
  const catchUp = useCallback(async () => {
    const before = current.current;
    if (!before.loaded || before.error) return;
    const loaded = before.messages.filter((m) => !m.pending).length;
    const page = await fetchPage(channelId, { limit: String(Math.min(100, Math.max(50, loaded))) }).catch(() => null);
    if (!page) return;
    setState((s) => {
      const last = lastStoredSeq(s.messages);
      const first = firstStoredSeq(page.messages);
      // More new messages than one page: the latest page alone.
      const gap = last !== null && first !== null && first > last + 1 && page.hasOlder;
      return {
        ...s,
        channel: page.channel,
        messages: gap ? mergeMessages(s.messages.filter((m) => m.pending || m.failed), page.messages) : mergeMessages(s.messages, page.messages),
        refs: mergeRefs(s.refs, page.refs),
        hasOlder: gap ? true : s.hasOlder,
        pinned: page.pinned ?? s.pinned,
      };
    });
  }, [channelId]);

  useEffect(() => {
    const changed = (e: Event) => {
      const ids = (e as CustomEvent<string[] | null>).detail;
      if (!ids || ids.includes(channelId)) void catchUp();
    };
    window.addEventListener(CHAT_CHANGED_EVENT, changed);
    return () => window.removeEventListener(CHAT_CHANGED_EVENT, changed);
  }, [channelId, catchUp]);

  const loadOlder = useCallback(async () => {
    const s = current.current;
    const first = firstStoredSeq(s.messages);
    if (busyOlder.current || !s.hasOlder || first === null) return;
    busyOlder.current = true;
    try {
      const page = await fetchPage(channelId, { before: String(first), limit: "50" });
      setState((x) => ({ ...x, messages: mergeMessages(x.messages, page.messages), refs: mergeRefs(x.refs, page.refs), hasOlder: !!page.hasOlder }));
    } catch {
      // Tried again with the next scroll.
    } finally {
      busyOlder.current = false;
    }
  }, [channelId]);

  const put = useCallback((messages: ChatMessage[]) => setState((s) => ({ ...s, messages: mergeMessages(s.messages, messages) })), []);
  const drop = useCallback((id: string) => setState((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== id) })), []);
  const setChannel = useCallback((patch: Partial<ChannelSummary>) => setState((s) => (s.channel ? { ...s, channel: { ...s.channel, ...patch } } : s)), []);
  const setPinned = useCallback((pinned: string[]) => setState((s) => ({ ...s, pinned })), []);
  return { ...state, retry, catchUp, loadOlder, put, drop, setChannel, setPinned };
}

// A thread: the message and all its replies, fetched again on the signal.
export function useThread(channelId: string | null, messageId: string | null) {
  const [state, setState] = useState<{ parent: ChatMessage | null; replies: ChatMessage[]; refs: ChatRefs; error: unknown }>({ parent: null, replies: [], refs: { users: {}, pages: {} }, error: null });
  const load = useCallback(async () => {
    if (!messageId) return;
    try {
      const data = await api<{ parent: ChatMessage; replies: ChatMessage[]; refs: ChatRefs }>(`/api/chat/thread?message=${messageId}`);
      setState((s) => ({ parent: data.parent, replies: mergeMessages(s.replies.filter((r) => r.pending || r.failed), data.replies), refs: data.refs, error: null }));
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
      if (!ids || (channelId && ids.includes(channelId))) void load();
    };
    window.addEventListener(CHAT_CHANGED_EVENT, changed);
    return () => window.removeEventListener(CHAT_CHANGED_EVENT, changed);
  }, [channelId, load]);
  const put = useCallback((replies: ChatMessage[]) => setState((s) => ({ ...s, replies: mergeMessages(s.replies, replies) })), []);
  const drop = useCallback((id: string) => setState((s) => ({ ...s, replies: s.replies.filter((r) => r.id !== id) })), []);
  return { ...state, reload: load, put, drop };
}
