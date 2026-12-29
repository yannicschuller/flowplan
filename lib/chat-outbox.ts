// One's own chat messages the server has not confirmed yet: on their way, or
// refused ("Nicht gesendet"). They used to live only in the open conversation
// – leaving it, or reloading, lost a message that had not gone out. Kept in
// this tab, and per account and conversation on this device; an end-to-end
// encrypted conversation's only in the tab (as with drafts, lib/chat-drafts.ts,
// which also removes them on signing out). Sending again uses the same id: the
// server answers a repeat with the stored message.
import type { ChatMessage } from "./chat-client";
import { UNSENT_PREFIX, unsentTab } from "./chat-unsent-flag";

export { UNSENT_PREFIX };
export const UNSENT_DAYS = 30;
export const UNSENT_PER_CONVERSATION = 50;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const here = (): Store | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};
export const unsentKey = (userId: string, channelId: string) => `${UNSENT_PREFIX}${userId}:${channelId}`;

const tab = unsentTab as Map<string, ChatMessage[]>;
const listeners = new Set<() => void>();
export const onUnsentChange = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function stored(key: string, store: Store | null, now: number): ChatMessage[] {
  try {
    const list = JSON.parse(store?.getItem(key) ?? "[]") as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (m): m is ChatMessage => !!m && typeof m.id === "string" && typeof m.text === "string" && typeof m.seq === "number" && Array.isArray(m.attachments) && now - m.createdAt < UNSENT_DAYS * 86_400_000,
    );
  } catch {
    return [];
  }
}
function write(key: string, list: ChatMessage[], store: Store | null) {
  try {
    if (list.length) store?.setItem(key, JSON.stringify(list.slice(-UNSENT_PER_CONVERSATION)));
    else store?.removeItem(key);
  } catch {
    // Storage full or blocked: this tab still has it.
  }
}

// `device`: not for an encrypted conversation.
export function keepUnsent(userId: string, message: ChatMessage, device: boolean, store = here(), now = Date.now()) {
  const key = unsentKey(userId, message.channelId);
  const others = (list: ChatMessage[]) => list.filter((m) => m.id !== message.id);
  tab.set(key, [...others(tab.get(key) ?? []), message]);
  // Whoever finds it after a reload finds it not sent.
  if (device) write(key, [...others(stored(key, store, now)), { ...message, pending: false, failed: true }], store);
  for (const listener of listeners) listener();
}
export function dropUnsent(userId: string, channelId: string, ids: readonly string[], store = here(), now = Date.now()) {
  const key = unsentKey(userId, channelId);
  const kept = stored(key, store, now);
  const left = kept.filter((m) => !ids.includes(m.id));
  if (left.length !== kept.length) write(key, left, store);
  const mine = tab.get(key) ?? [];
  if (mine.some((m) => ids.includes(m.id))) tab.set(key, mine.filter((m) => !ids.includes(m.id)));
}
// In the order written; this tab's own state of a message wins ("on its way").
export function unsentOf(userId: string, channelId: string, device: boolean, store = here(), now = Date.now()): ChatMessage[] {
  const key = unsentKey(userId, channelId);
  const byId = new Map((device ? stored(key, store, now) : []).map((m) => [m.id, m]));
  for (const m of tab.get(key) ?? []) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt || a.seq - b.seq);
}
export function forgetUnsentInTab(prefix = UNSENT_PREFIX) {
  for (const key of [...tab.keys()]) if (key.startsWith(prefix)) tab.delete(key);
}

// One after the other per conversation: messages written quickly arrive in
// the order they were written.
const lanes = new Map<string, Promise<unknown>>();
export function inOrder<T>(channelId: string, task: () => Promise<T>): Promise<T> {
  const run = (lanes.get(channelId) ?? Promise.resolve()).then(task, task);
  const lane = run.catch(() => undefined).then(() => {
    if (lanes.get(channelId) === lane) lanes.delete(channelId);
  });
  lanes.set(channelId, lane);
  return run;
}
