"use client";
// A conversation's messages in the open view (#951): the latest page, older
// pages while scrolling up (by message number), what is new or changed after
// the live signal names the conversation, and messages written here shown
// at once (pending) until the server's copy replaces them.
import { useCallback, useRef, useState } from "react";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { api, friendlyError, isTransient } from "@/modules/ui/ui/ui";
import { CHAT_CHANGED_EVENT } from "@/modules/ui/ui/use-workspace-signals";
import { firstStoredSeq, lastStoredSeq, mergeMessages, type ChatMessage } from "@/modules/chat/chat-client";
import type { ChannelSummary } from "@/modules/chat/chat";
import type { ChatRefs } from "./chat-text";

type Page = { channel: ChannelSummary; messages: ChatMessage[]; refs: ChatRefs; hasOlder?: boolean; hasNewer?: boolean; pinned?: string[] };
export type Conversation = {
  channel: ChannelSummary | null;
  messages: ChatMessage[];
  refs: ChatRefs;
  hasOlder: boolean;
  error: string | null;
  loaded: boolean;
  pinned: string[];
};
const mergeRefs = (a: ChatRefs, b: ChatRefs): ChatRefs => ({ users: { ...a.users, ...b.users }, pages: { ...a.pages, ...b.pages } });
const EMPTY: Conversation = { channel: null, messages: [], refs: { users: {}, pages: {} }, hasOlder: false, error: null, loaded: false, pinned: [] };

async function fetchPage(channelId: string, params: Record<string, string>, signal?: AbortSignal) {
  const page = await api<Page>(`/api/chat/messages?${new URLSearchParams({ channel: channelId, ...params })}`, undefined, {}, signal);
  if (page?.channel?.id !== channelId || !Array.isArray(page.messages) || !page.refs) throw new Error("Invalid chat page");
  return page;
}

function unsent(message: ChatMessage) {
  return message.pending || message.failed;
}

function refreshFailed(cause: unknown) {
  if (cause instanceof Error && cause.name === "AbortError") return;
  if (!isTransient(cause)) console.warn("Chat refresh failed");
}

function useChatChanges(channelId: string | null, refresh: () => Promise<void>) {
  useWindowListener(CHAT_CHANGED_EVENT, (event) => {
    const ids: string[] | null = event instanceof CustomEvent ? event.detail : null;
    if (!ids || (channelId && ids.includes(channelId))) refresh().catch(refreshFailed);
  });
}

export function useConversation(channelId: string, around: number | null) {
  const [state, setState] = useState(() => ({ ...EMPTY, channelId, around }));
  if (state.channelId !== channelId || state.around !== around) {
    const messages = state.channelId === channelId ? state.messages.filter(unsent) : [];
    setState({ ...EMPTY, channelId, around, messages });
  }
  const currentRef = useLiveRef(state);
  const latest = useRef(0);
  const lifetime = useRef<AbortSignal | null>(null);
  const pendingRefresh = useRef(false);
  const busyOlder = useRef<AbortSignal | null>(null);
  const catchUp = useCallback(async (initial?: Page) => {
    const signal = lifetime.current;
    if (!signal || signal.aborted || currentRef.current?.channelId !== channelId) return;
    const before = initial ?? currentRef.current;
    if (!initial && !currentRef.current.loaded) {
      pendingRefresh.current = true;
      return;
    }
    if (!initial && currentRef.current.error) return;
    const request = ++latest.current;
    const loaded = before.messages.filter((m) => !unsent(m)).length;
    const limit = String(Math.min(100, Math.max(50, loaded)));
    const linked = !!initial && currentRef.current.around !== null;
    let after = linked ? lastStoredSeq(initial.messages) : null;
    try {
      do {
        const page = await fetchPage(channelId, after === null ? { limit } : { after: String(after), limit }, signal);
        if (signal.aborted || latest.current !== request) return;
        setState((s) => {
          const last = lastStoredSeq(s.messages);
          const first = firstStoredSeq(page.messages);
          const gap = !linked && last !== null && first !== null && first > last + 1 && page.hasOlder;
          return {
            ...s,
            channel: page.channel,
            messages: mergeMessages(gap ? s.messages.filter(unsent) : s.messages, page.messages),
            refs: mergeRefs(s.refs, page.refs),
            hasOlder: gap || s.hasOlder,
            pinned: page.pinned ?? s.pinned,
          };
        });
        const next = lastStoredSeq(page.messages);
        if (!page.hasNewer || after === null || next === null || next <= after) break;
        after = next;
      } while (latest.current === request);
    } catch (error) {
      refreshFailed(error);
    }
  }, [channelId, currentRef]);

  const firstPage = useCallback(async (signal: AbortSignal) => {
    lifetime.current = signal;
    pendingRefresh.current = false;
    if (around === -1) return null;
    return fetchPage(channelId, around !== null ? { before: String(around + 25), limit: "50" } : { limit: "50" }, signal);
  }, [around, channelId]);
  useAbortableTask(firstPage, {
    onSuccess(page) {
      if (!page) return;
      setState((s) => ({ ...s, channel: page.channel, messages: mergeMessages(s.messages, page.messages), refs: page.refs,
        hasOlder: !!page.hasOlder, error: null, loaded: true, pinned: page.pinned ?? [] }));
      if (around !== null || pendingRefresh.current) catchUp(page).catch(refreshFailed);
    },
    onError(error) {
      setState((s) => ({ ...s, error: friendlyError(error), loaded: true }));
    },
  });
  useChatChanges(channelId, catchUp);

  const loadOlder = useCallback(async () => {
    const s = currentRef.current;
    const signal = lifetime.current;
    if (!signal || signal.aborted || busyOlder.current === signal || !s?.hasOlder || s.channelId !== channelId) return;
    const first = firstStoredSeq(s.messages);
    if (first === null) return;
    busyOlder.current = signal;
    const work = async () => {
      try {
        const page = await fetchPage(channelId, { before: String(first), limit: "50" }, signal);
        if (signal.aborted) return;
        setState((x) => firstStoredSeq(x.messages) !== first ? x : ({
          ...x, messages: mergeMessages(page.messages, x.messages), refs: mergeRefs(page.refs, x.refs), hasOlder: !!page.hasOlder,
        }));
      } catch (error) {
        refreshFailed(error);
      }
    };
    await work().finally(() => {
      if (busyOlder.current === signal) busyOlder.current = null;
    });
  }, [channelId, currentRef]);

  const put = useCallback((messages: ChatMessage[]) => setState((s) => s.channelId === channelId ? { ...s, messages: mergeMessages(s.messages, messages) } : s), [channelId]);
  const drop = useCallback((id: string) => setState((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== id) })), []);
  const setChannel = useCallback((patch: Partial<ChannelSummary>) => setState((s) => (s.channel?.id === channelId ? { ...s, channel: { ...s.channel, ...patch } } : s)), [channelId]);
  const setPinned = useCallback((pinned: string[]) => setState((s) => s.channelId === channelId ? { ...s, pinned } : s), [channelId]);
  return { ...state, catchUp, loadOlder, put, drop, setChannel, setPinned };
}

type Thread = { parent: ChatMessage | null; replies: ChatMessage[]; refs: ChatRefs; error: string | null };
const EMPTY_THREAD: Thread = { parent: null, replies: [], refs: EMPTY.refs, error: null };

export function useThread(channelId: string | null, messageId: string | null) {
  const [state, setState] = useState(() => ({ ...EMPTY_THREAD, scope: { channelId, messageId } }));
  const { scope } = state;
  if (scope.channelId !== channelId || scope.messageId !== messageId) {
    setState({ ...EMPTY_THREAD, scope: { channelId, messageId } });
  }
  const latest = useRef(0);
  const currentRef = useLiveRef(state);
  const load = useCallback(async (signal?: AbortSignal) => {
    const before = currentRef.current;
    if (!scope.messageId || before?.scope !== scope) return;
    const request = ++latest.current;
    try {
      const data = await api<{ parent: ChatMessage; replies: ChatMessage[]; refs: ChatRefs }>(
        `/api/chat/thread?message=${scope.messageId}`, undefined, {}, signal,
      );
      if (signal?.aborted || request !== latest.current || currentRef.current?.scope !== scope) return;
      if (data.parent.id !== scope.messageId || data.parent.channelId !== scope.channelId || !Array.isArray(data.replies) || !data.refs) {
        setState((s) => s.scope === scope ? { ...s, error: friendlyError(new Error("Invalid chat thread")) } : s);
        return;
      }
      const previous = new Set(before.replies);
      setState((s) => {
        if (s.scope !== scope) return s;
        const keep = s.replies.filter((reply) => unsent(reply) || !previous.has(reply));
        return { scope, parent: data.parent, replies: mergeMessages(keep, data.replies), refs: data.refs, error: null };
      });
    } catch (error) {
      if (!signal?.aborted && request === latest.current && currentRef.current?.scope === scope) setState((s) => s.scope === scope ? { ...s, error: friendlyError(error) } : s);
    }
  }, [scope, currentRef]);
  useAbortableTask(load, { onError: refreshFailed });
  useChatChanges(channelId, load);
  const put = useCallback((replies: ChatMessage[]) => setState((s) => s.scope === scope ? { ...s, replies: mergeMessages(s.replies, replies) } : s), [scope]);
  return { ...state, reload: load, put };
}
