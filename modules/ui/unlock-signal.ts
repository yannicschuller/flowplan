import type { z } from "zod";
// Signals that an unlock ended – of a protected page's space (#950) or of a
// journal's PIN – for open tabs to switch to the lock screen without a
// reload (modules/documents/ui/unlock-watch.ts). Kept tiny: lib/ui's requests and the
// "Sperren" buttons use it on every page.

// A request of this tab was answered 423 (locked).
export const LOCKED_EVENT = "flowplan:locked";
// The other tabs of this browser: BroadcastChannel, else a storage event.
export const UNLOCK_CHANNEL = "flowplan-unlock";
export type LockedDetail = { url: string; pageId?: string };

export function noteLocked(url: string, body?: z.core.$loose["in"]) {
  if (typeof window === "undefined") return;
  const pageId = body && typeof body === "object" && typeof (body as { pageId?: unknown }).pageId === "string" ? (body as { pageId: string }).pageId : undefined;
  window.dispatchEvent(new CustomEvent<LockedDetail>(LOCKED_EVENT, { detail: { url, pageId } }));
}

// "Sperren" in this tab: `protected:<space id>` (or `protected:*` for every
// space) or `journal:<journal id>`.
export function announceLock(key: string) {
  if (typeof window === "undefined") return;
  try {
    const channel = new BroadcastChannel(UNLOCK_CHANNEL);
    channel.postMessage({ lock: key });
    channel.close();
  } catch {
    try {
      localStorage.setItem(UNLOCK_CHANNEL, JSON.stringify({ lock: key, at: Date.now() }));
    } catch {}
  }
}

type Shielded = {
  page: { id: string };
  locked?: unknown;
  protection?: { spaceId: string; rootId: string; until: number | null } | null;
  journalUnlock?: { journalId: string; until: number } | null;
};
// What an open page's unlock watch needs (modules/documents/ui/unlock-watch.ts), as
// one string so an unchanged answer keeps the watch: the locks, the pages
// they are about and the earliest end. null: nothing to watch.
export function shieldWatch(data: Shielded | null | undefined) {
  if (!data || data.locked || (!data.protection && !data.journalUnlock)) return null;
  const keys: string[] = [],
    ids = [data.page.id],
    ends: number[] = [];
  if (data.protection) {
    keys.push(`protected:${data.protection.spaceId}`);
    ids.push(data.protection.rootId);
    if (typeof data.protection.until === "number") ends.push(data.protection.until);
  }
  if (data.journalUnlock) {
    keys.push(`journal:${data.journalUnlock.journalId}`);
    ids.push(data.journalUnlock.journalId);
    ends.push(data.journalUnlock.until);
  }
  return JSON.stringify({ keys, ids: [...new Set(ids)], until: ends.length ? Math.min(...ends) : null });
}
