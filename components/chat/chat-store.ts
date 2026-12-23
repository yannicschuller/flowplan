"use client";
// The chat's conversations in this tab (#951): one list per workspace
// (GET /api/chat/channels), shared by the sidebar section and the open
// conversations, fetched again when the live signal names a conversation
// (components/use-workspace-signals.ts, CHAT_CHANGED_EVENT) and when the
// tab is shown again – and when a voice room's call changes ("calls"
// part). Loaded with the chat only (components/chat/).
import { useSyncExternalStore } from "react";
import type { ChannelSummary } from "@/lib/chat";
import { CHAT_CHANGED_EVENT } from "../use-workspace-signals";

// showTyping: "Anzeigen, wenn ich schreibe" (lib/chat-typing.ts).
export type ChatList = { enabled: boolean; retentionDays: number | null; showTyping?: boolean; channels: ChannelSummary[]; direct: ChannelSummary[] };
type Entry = { list: ChatList | null; error: string | null; loading: Promise<void> | null; again: boolean };

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let revision = 0;
const emit = () => {
  revision++;
  for (const listener of [...listeners]) listener();
};
const entryOf = (workspaceId: string) => {
  let entry = entries.get(workspaceId);
  if (!entry) entries.set(workspaceId, (entry = { list: null, error: null, loading: null, again: false }));
  return entry;
};

export function loadChatList(workspaceId: string): Promise<void> {
  const entry = entryOf(workspaceId);
  if (entry.loading) {
    // A change came in while asking: once more after this answer.
    entry.again = true;
    return entry.loading;
  }
  entry.loading = (async () => {
    try {
      const response = await fetch(`/api/chat/channels?workspace=${encodeURIComponent(workspaceId)}`, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : String(response.status));
      entry.list = data as ChatList;
      entry.error = null;
    } catch (error) {
      entry.error = (error as Error).message;
    } finally {
      entry.loading = null;
      emit();
      if (entry.again) {
        entry.again = false;
        void loadChatList(workspaceId);
      }
    }
  })();
  return entry.loading;
}

// A conversation changed here (read, notification level): at once in every
// view, before the server's answer.
export function patchConversation(workspaceId: string, id: string, patch: Partial<ChannelSummary>) {
  const list = entries.get(workspaceId)?.list;
  if (!list) return;
  const change = (c: ChannelSummary) => (c.id === id ? { ...c, ...patch } : c);
  entries.get(workspaceId)!.list = { ...list, channels: list.channels.map(change), direct: list.direct.map(change) };
  emit();
}
// "Anzeigen, wenn ich schreibe" changed here: every view at once.
export function patchChatList(workspaceId: string, patch: Partial<Pick<ChatList, "showTyping">>) {
  const entry = entries.get(workspaceId);
  if (!entry?.list) return;
  entry.list = { ...entry.list, ...patch };
  emit();
}
export function conversationOf(workspaceId: string, id: string | null | undefined): ChannelSummary | undefined {
  const list = entries.get(workspaceId)?.list;
  if (!list || !id) return undefined;
  return list.channels.find((c) => c.id === id) ?? list.direct.find((c) => c.id === id);
}
// Any workspace's copy of a conversation (a notification may lead to
// another workspace's conversation).
export function knownConversation(id: string | null | undefined): ChannelSummary | undefined {
  for (const workspaceId of entries.keys()) {
    const found = conversationOf(workspaceId, id);
    if (found) return found;
  }
  return undefined;
}

// Changes from the live signal and the tab coming back: the list again,
// a little later, once for a burst of signals.
let timer: number | null = null;
function refetchSoon() {
  if (timer !== null) return;
  timer = window.setTimeout(() => {
    timer = null;
    if (document.visibilityState === "hidden") return;
    for (const workspaceId of entries.keys()) void loadChatList(workspaceId);
  }, 300);
}
// A call started, ended or changed who is in it (the live signal's "calls"
// part): the list again when it is a voice room's (schema 187) – the
// sidebar lists who is in it. null: every call may have changed.
function callsChanged(e: Event) {
  const keys = (e as CustomEvent<string[] | null>).detail;
  const voice = [...entries.values()].some((entry) => entry.list?.channels.some((c) => c.rules?.voice && (!keys || keys.includes(`channel:${c.id}`))));
  if (voice) refetchSoon();
}
let watching = false;
function watch() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener(CHAT_CHANGED_EVENT, refetchSoon);
  window.addEventListener("flowplan:calls-changed", callsChanged);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refetchSoon());
}

const subscribe = (listener: () => void) => {
  watch();
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => revision;
// While React takes over the server's page: the server knows no list, so
// one that is already here waits until then. Otherwise the unread count
// appears where the server's page has none, and React builds the whole page
// anew – a click just then is lost (#1543).
const HYDRATING = -1;
const serverSnapshot = () => HYDRATING;
export function useChatList(workspaceId: string): { list: ChatList | null; error: string | null } {
  const hydrating = useSyncExternalStore(subscribe, snapshot, serverSnapshot) === HYDRATING;
  const entry = entryOf(workspaceId);
  if (!entry.list && !entry.loading && !entry.error && typeof window !== "undefined") queueMicrotask(() => void loadChatList(workspaceId));
  if (hydrating) return { list: null, error: null };
  return { list: entry.list, error: entry.list ? null : entry.error };
}
