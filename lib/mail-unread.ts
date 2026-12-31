// The unread mail count for the Mail tab's badge and the phone's bottom bar
// (docs/specs/mail.md, part 3). The mail client (a chunk loaded on demand,
// components/mail) writes it once it is unlocked and has counted the
// inboxes; the shell only reads it here, so the badge needs none of the
// client's code. While locked it is the server's last count of the accounts
// a person lets the server check (#1981, lib/mail-fetch.ts), else zero.
import { useEffect, useSyncExternalStore } from "react";
import type { MailFetchCount } from "./mail-client-config";

// null: locked, or unlocked and not counted yet.
let live: number | null = null;
let server = new Map<string, MailFetchCount>();
let shown = 0;
const listeners = new Set<() => void>();

function publish() {
  let next = live ?? 0;
  if (live === null) for (const account of server.values()) next += account.unread;
  if (next === shown) return;
  shown = next;
  for (const listener of listeners) listener();
}

export function setMailUnread(count: number | null) {
  live = count === null ? null : Math.max(0, Math.floor(count) || 0);
  publish();
}

// The server's counts. One older than what the open mail client counted
// itself (rememberMailUnread) does not bring read mails back.
export function setServerMailUnread(counts: MailFetchCount[]) {
  const before = server;
  server = new Map(counts.map((c) => [c.accountId, (before.get(c.accountId)?.checkedAt ?? 0) > c.checkedAt ? before.get(c.accountId)! : c]));
  publish();
}
// Mail is about to lock: what it counted last, until the server's next check.
export function rememberMailUnread(accountId: string, unread: number, now = Date.now()) {
  if (server.has(accountId)) server.set(accountId, { accountId, unread, checkedAt: now });
}

const REFRESH = 5 * 60_000;
// Keeps the server's counts current in the shell while mail is locked.
export function useServerMailUnread(counts: MailFetchCount[] | null) {
  useEffect(() => {
    setServerMailUnread(counts ?? []);
  }, [counts]);
  const offered = counts !== null;
  useEffect(() => {
    if (!offered) return;
    let asked = Date.now();
    const refresh = async () => {
      if (live !== null || !server.size || document.visibilityState !== "visible" || Date.now() - asked < REFRESH - 1000) return;
      asked = Date.now();
      try {
        const response = await fetch("/api/mail/fetch", { cache: "no-store", credentials: "same-origin" });
        if (response.ok) setServerMailUnread(((await response.json()) as { accounts: (MailFetchCount & { state: string })[] }).accounts.filter((a) => a.state !== "auth"));
      } catch {
        // Offline: the last count stays.
      }
    };
    const timer = setInterval(() => void refresh(), REFRESH);
    const seen = () => void refresh();
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [offered]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useMailUnread = () => useSyncExternalStore(subscribe, () => shown, () => 0);
