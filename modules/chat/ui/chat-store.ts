"use client";
// The chat's conversations in this tab (#951): one list per workspace
// (GET /api/chat/channels), shared by the sidebar section and the open
// conversations, fetched again when the live signal names a conversation
// (modules/ui/ui/use-workspace-signals.ts, CHAT_CHANGED_EVENT) and when the
// tab is shown again – and when a voice room's call changes ("calls"
// part). Loaded with the chat only (modules/chat/ui/).
import { useCallback, useSyncExternalStore } from "react";
import { api, friendlyError } from "@/modules/ui/ui/ui";
import type { ChannelSummary, listChannels } from "@/modules/chat/chat";
import { CHAT_CHANGED_EVENT } from "@/modules/ui/ui/use-workspace-signals";

// GET /api/chat/channels as the server answers it.
export type ChatList = Awaited<ReturnType<typeof listChannels>>;
type Entry = { viewer?: string; list: ChatList | null; error: string | null; loading: Promise<void> | null; queued: Promise<void> | null };

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let revision = 0;
const emit = () => {
  revision++;
  for (const listener of Array.from(listeners)) listener();
};
const entryOf = (workspaceId: string) => {
  let entry = entries.get(workspaceId);
  if (!entry) entries.set(workspaceId, (entry = { list: null, error: null, loading: null, queued: null }));
  return entry;
};

export function loadChatList(workspaceId: string): Promise<void> {
  const entry = entryOf(workspaceId);
  if (entry.loading) {
    // A change came in while asking: once more after this answer.
    entry.queued ??= entry.loading.then(() => {
      entry.queued = null;
      if (entries.get(workspaceId) === entry) return loadChatList(workspaceId);
    });
    return entry.queued;
  }
  entry.loading = refreshList(workspaceId, entry);
  return entry.loading;
}

async function refreshList(workspaceId: string, entry: Entry) {
  try {
    const list = await api<ChatList>(`/api/chat/channels?workspace=${encodeURIComponent(workspaceId)}`);
    if (!Array.isArray(list?.channels) || !Array.isArray(list.direct)) throw new Error("Invalid chat list");
    entry.list = list;
    entry.error = null;
  } catch (error) {
    entry.error = friendlyError(error);
  } finally {
    entry.loading = null;
    emit();
  }
}

function requestList(workspaceId: string) {
  loadChatList(workspaceId).catch(() => console.warn("Chat list refresh failed"));
}

// A conversation changed here (read, notification level): at once in every
// view, before the server's answer.
export function patchConversation(workspaceId: string, id: string, patch: Partial<ChannelSummary>) {
  const entry = entries.get(workspaceId);
  if (!entry?.list) return;
  const { list } = entry;
  const change = (c: ChannelSummary) => (c.id === id ? { ...c, ...patch } : c);
  entry.list = { ...list, channels: list.channels.map(change), direct: list.direct.map(change) };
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
    for (const workspaceId of entries.keys()) requestList(workspaceId);
  }, 300);
}
// A call started, ended or changed who is in it (the live signal's "calls"
// part): the list again when it is a voice room's (schema 187) – the
// sidebar lists who is in it. null: every call may have changed.
function callsChanged(e: Event) {
  const keys: string[] | null = e instanceof CustomEvent ? e.detail : null;
  const voice = [...entries.values()].some((entry) => entry.list?.channels.some((c) => c.rules?.voice && (!keys || keys.includes(`channel:${c.id}`))));
  if (voice) refetchSoon();
}
let watching = false;
function watch() {
  if (watching) return;
  watching = true;
  window.addEventListener(CHAT_CHANGED_EVENT, refetchSoon);
  window.addEventListener("flowplan:calls-changed", callsChanged);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refetchSoon());
}

const snapshot = () => revision;
// While React takes over the server's page: the server knows no list, so
// one that is already here waits until then. Otherwise the unread count
// appears where the server's page has none, and React builds the whole page
// anew – a click just then is lost (#1543).
const HYDRATING = -1;
const serverSnapshot = () => HYDRATING;
export function useChatList(workspaceId: string, viewer?: string) {
  const subscribe = useCallback((listener: () => void) => {
    watch();
    listeners.add(listener);
    const previous = entries.get(workspaceId);
    if (viewer && previous?.viewer && viewer !== previous.viewer) {
      entries.delete(workspaceId);
      emit();
    }
    const entry = entryOf(workspaceId);
    if (viewer) entry.viewer = viewer;
    if (!entry.list && !entry.loading && !entry.error) requestList(workspaceId);
    return () => listeners.delete(listener);
  }, [workspaceId, viewer]);
  const seen = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return listOf(workspaceId, viewer, seen);
}
// `seen` (the store's revision) is an argument so the React Compiler re-reads
// the mutable `entries` map whenever the store changed, not only when the
// workspace or viewer did.
function listOf(workspaceId: string, viewer: string | undefined, seen: number) {
  if (seen === HYDRATING) return { list: null, error: null };
  const entry = entries.get(workspaceId);
  if (viewer && entry?.viewer && entry.viewer !== viewer) return { list: null, error: null };
  return { list: entry?.list ?? null, error: entry?.list ? null : (entry?.error ?? null) };
}
