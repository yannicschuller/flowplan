"use client";
// The chat's conversations in this tab (#951): one list per workspace
// (GET /api/chat/channels), shared by the sidebar section and the open
// conversations. When the live signal names conversations
// (components/use-workspace-signals.ts, CHAT_CHANGED_EVENT), or a voice
// room's call changes ("calls" part), these alone are fetched again, and what
// changed before the first signal once the signals begin; the
// whole list after a reconnect, when the tab is shown again, and with a
// signal once it is FULL_EVERY_MS old (what no signal tells of: the
// notification level set on another device). Loaded with the chat only
// (components/chat/).
import { useSyncExternalStore } from "react";
import type { ChannelPlace, ChannelSummary } from "@/lib/chat";
import { CHANNELS_ASKED, nextUnmute, withConversations } from "@/lib/chat-client";
import { api } from "../ui";
import { CHAT_CHANGED_EVENT } from "../use-workspace-signals";

// showTyping: "Anzeigen, wenn ich schreibe" (lib/chat-typing.ts).
export type ChatList = { enabled: boolean; retentionDays: number | null; showTyping?: boolean; channels: ChannelSummary[]; direct: ChannelSummary[] };
// What to fetch: the whole list, or these conversations.
type Asked = "all" | ReadonlySet<string>;
// `again`: what came in while asking; `full`: when the whole list was fetched.
type Entry = { list: ChatList | null; error: unknown; loading: Promise<void> | null; again: Asked | null; full: number };
const FULL_EVERY_MS = 5 * 60_000;
const both = (a: Asked | null, b: Asked): Asked => (a === "all" || b === "all" ? "all" : new Set([...(a ?? []), ...b]));

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let revision = 0;
const emit = () => {
  revision++;
  watchUnmute();
  for (const listener of [...listeners]) listener();
};
const entryOf = (workspaceId: string) => {
  let entry = entries.get(workspaceId);
  if (!entry) entries.set(workspaceId, (entry = { list: null, error: null, loading: null, again: null, full: 0 }));
  return entry;
};

// Muted for a while: nothing comes from the server when that time is over,
// so the lists are drawn again then and the numbers are back (at most eight
// days ahead, lib/chat.ts SNOOZE_MAX_MS).
// A delay above about 24 days fires at once: a device whose clock is that far
// behind would redraw without end, so it looks again after that time instead.
const LONGEST_DELAY_MS = 2_147_000_000;
let unmuteTimer: number | null = null;
function watchUnmute() {
  if (typeof window === "undefined") return;
  if (unmuteTimer !== null) window.clearTimeout(unmuteTimer);
  const now = Date.now();
  const at = nextUnmute([...entries.values()].flatMap(({ list }) => (list ? [...list.channels, ...list.direct] : [])), now);
  unmuteTimer = at === null ? null : window.setTimeout(emit, Math.min(at - now + 1, LONGEST_DELAY_MS));
}

// `anew`: asked for by hand ("Erneut versuchen"), without waiting for a
// request that does not answer.
export const loadChatList = (workspaceId: string, anew = false) => load(workspaceId, "all", anew);
function load(workspaceId: string, asked: Asked, anew = false): Promise<void> {
  const entry = entryOf(workspaceId);
  if (entry.loading && !anew) {
    // A change came in while asking: once more after this answer.
    entry.again = both(entry.again, asked);
    return entry.loading;
  }
  let only = entry.list && asked !== "all" && asked.size <= CHANNELS_ASKED && Date.now() - entry.full < FULL_EVERY_MS ? [...asked] : null;
  // None named (the live signals have just begun): any one brings the order,
  // which tells whether others changed.
  if (only && !only.length) {
    const any = entry.list!.channels[0] ?? entry.list!.direct[0];
    only = any ? [any.id] : null;
  }
  entry.loading = (async () => {
    const url = `/api/chat/channels?workspace=${encodeURIComponent(workspaceId)}`;
    try {
      const answer = await api<ChatList & { order?: ChannelPlace[] }>(only ? `${url}&ids=${only.join(",")}` : url);
      // entry.list, not `known`: changed here meanwhile (patchConversation).
      const { list, also } = withConversations(entry.list, answer);
      entry.list = list;
      if (also.length) entry.again = both(entry.again, new Set(also));
      if (!only) entry.full = Date.now();
      entry.error = null;
    } catch (error) {
      entry.error = error;
      // What was missed comes with the whole list.
      entry.full = 0;
    } finally {
      entry.loading = null;
      emit();
      if (entry.again) {
        const again = entry.again;
        entry.again = null;
        void load(workspaceId, again);
      }
    }
  })();
  if (anew) {
    entry.error = null;
    emit();
  }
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

// Changes from the live signal and the tab coming back: what changed again,
// a little later, once for a burst of signals, and not in the same instant
// in every tab that hears of it. After a reconnect (every conversation may
// have changed: null) within a longer moment: after a restart all tabs hear
// that at once, and the whole list is much to ask for.
const SPREAD_MS = 400,
  RECONNECT_SPREAD_MS = 2000;
let timer: number | null = null,
  due = 0,
  wanted: Asked | null = null;
function refetchSoon(asked: Asked, spread = 0) {
  wanted = both(wanted, asked);
  const wait = 300 + Math.random() * spread;
  if (timer !== null) {
    if (due <= Date.now() + wait) return;
    window.clearTimeout(timer);
  }
  due = Date.now() + wait;
  timer = window.setTimeout(() => {
    timer = null;
    const now = wanted ?? "all";
    wanted = null;
    // Hidden: the whole list once the tab is shown.
    if (document.visibilityState === "hidden") return;
    for (const workspaceId of entries.keys()) void load(workspaceId, now);
  }, wait);
}
function chatsChanged(e: Event) {
  const ids = (e as CustomEvent<string[] | null>).detail;
  refetchSoon(ids ? new Set(ids) : "all", ids ? SPREAD_MS : RECONNECT_SPREAD_MS);
}
// A call started, ended or changed who is in it (the live signal's "calls"
// part): the list again when it is a voice room's (schema 187) – the
// sidebar lists who is in it. null: every call may have changed.
function callsChanged(e: Event) {
  const keys = (e as CustomEvent<string[] | null>).detail;
  const voice = [...entries.values()].some((entry) => entry.list?.channels.some((c) => c.rules?.voice && (!keys || keys.includes(`channel:${c.id}`))));
  if (voice) refetchSoon(keys ? new Set(keys.filter((k) => k.startsWith("channel:")).map((k) => k.slice("channel:".length))) : "all", keys ? SPREAD_MS : RECONNECT_SPREAD_MS);
}
let watching = false;
function watch() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener(CHAT_CHANGED_EVENT, chatsChanged);
  window.addEventListener("flowplan:calls-changed", callsChanged);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refetchSoon("all"));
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
export function useChatList(workspaceId: string): { list: ChatList | null; error: unknown } {
  const hydrating = useSyncExternalStore(subscribe, snapshot, serverSnapshot) === HYDRATING;
  const entry = entryOf(workspaceId);
  if (!entry.list && !entry.loading && !entry.error && typeof window !== "undefined") queueMicrotask(() => void loadChatList(workspaceId));
  if (hydrating) return { list: null, error: null };
  return { list: entry.list, error: entry.list ? null : entry.error };
}
