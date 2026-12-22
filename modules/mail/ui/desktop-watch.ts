// "Neue Mails auch melden, wenn Flowplan geschlossen ist" in the desktop app
// (docs/specs/mail.md "Desktop watch", modules/mail/mail-desktop-watch.ts): the
// runtime's side. With mail unlocked it
// - hands each watched account's sign-in to the app again when it changed
//   (a new password, a new refresh token) – compared by a SHA-256 of it,
//   the sign-in itself is not kept here –,
// - stops the watch of accounts no longer in the vault,
// - tells the app whether this page announces new mail itself (unlocked,
//   notifications on and allowed), so the app does not show them twice.
import { useSyncExternalStore } from "react";
import type { MailAccount } from "@/modules/mail/mail-app/accounts";
import { desktopMailWatch, normalizeWatchStatus, watchHandover, type MailWatchBridge, type MailWatchStatus } from "@/modules/mail/mail-desktop-watch";
import { useSubscription } from "@/modules/ui/ui/effects";
import { warnFailure, type MailRuntime } from "./runtime";

type WatchResult = Awaited<ReturnType<MailWatchBridge["enable"]>>;

let status: MailWatchStatus | null = null;
const listeners = new Set<() => void>();
const publish = (next: MailWatchStatus | null) => {
  status = next;
  for (const listener of listeners) listener();
};
const handed = new Map<string, string>(); // account id → fingerprint of the sign-in handed over
const installed = new WeakSet<MailRuntime>();

async function fingerprint(account: MailAccount): Promise<string> {
  const auth = account.auth.kind === "password" ? account.auth.password : account.auth.refreshToken;
  const data = new TextEncoder().encode(JSON.stringify([account.imap.host, account.imap.user, account.label, account.auth.kind, auth]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function refreshWatchStatus(runtime: MailRuntime, bridge: MailWatchBridge | null = desktopMailWatch()): Promise<MailWatchStatus | null> {
  if (!bridge) return null;
  try {
    const next = normalizeWatchStatus(await bridge.status(runtime.userId));
    publish(next);
    return next;
  } catch {
    return status;
  }
}

async function hand(runtime: MailRuntime, bridge: MailWatchBridge, account: MailAccount): Promise<WatchResult> {
  const payload = watchHandover(account, { userId: runtime.userId, microsoftClientId: runtime.boot.oauth.microsoft });
  if (!payload) return { ok: false, error: "oauth-off" };
  const result = await bridge.enable(payload);
  if (result?.ok) handed.set(account.id, await fingerprint(account));
  return result ?? { ok: false };
}

async function release(bridge: MailWatchBridge, account: MailAccount): Promise<WatchResult> {
  await bridge.disable(account.id);
  handed.delete(account.id);
  return { ok: true };
}

// Switches the watch of one account on (hands its sign-in over) or off.
export async function setAccountWatch(runtime: MailRuntime, account: MailAccount, on: boolean): Promise<WatchResult> {
  const bridge = desktopMailWatch();
  if (!bridge) return { ok: false, error: "unavailable" };
  const result = on ? await hand(runtime, bridge, account) : await release(bridge, account);
  await refreshWatchStatus(runtime, bridge);
  return result;
}

function pollWatchStatus(runtime: MailRuntime) {
  const refresh = () => {
    refreshWatchStatus(runtime).catch(warnFailure("Mail: desktop watch status not read"));
  };
  refresh();
  const timer = setInterval(refresh, 5000);
  return () => clearInterval(timer);
}

export function useDesktopWatch(runtime: MailRuntime): MailWatchStatus | null {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => status,
    () => null,
  );
  // While shown: the states (connected, sign-in refused …) every few seconds.
  useSubscription(() => (desktopMailWatch() ? pollWatchStatus(runtime) : () => {}), [runtime]);
  return value;
}

export function installDesktopWatch(runtime: MailRuntime) {
  const bridge = desktopMailWatch();
  if (!bridge || installed.has(runtime) || typeof window === "undefined") return;
  installed.add(runtime);
  let active: boolean | null = null;
  let accounts: MailAccount[] | null = null;
  let unlockedAt = 0;
  let cleanup: ReturnType<typeof setTimeout> | null = null;

  const sync = async () => {
    const snap = runtime.getSnapshot();
    if (snap.phase !== "unlocked") return;
    const watched = (await refreshWatchStatus(runtime, bridge))?.accounts ?? [];
    for (const entry of watched) {
      const account = runtime.getSnapshot().accounts.find((a) => a.id === entry.accountId);
      if (!account || runtime.getSnapshot().phase !== "unlocked") continue;
      if (handed.get(account.id) !== (await fingerprint(account))) await hand(runtime, bridge, account).catch(warnFailure("Mail: sign-in not handed to the desktop watch"));
    }
  };
  // Accounts no longer in the vault (removed here or on another device): the
  // watch ends. Only a while after unlocking – shared mailboxes come later.
  const prune = async () => {
    const snap = runtime.getSnapshot();
    if (snap.phase !== "unlocked") return;
    const watched = (await refreshWatchStatus(runtime, bridge))?.accounts ?? [];
    const ids = new Set(runtime.getSnapshot().accounts.map((a) => a.id));
    for (const entry of watched) if (!ids.has(entry.accountId)) await bridge.disable(entry.accountId).catch(warnFailure("Mail: desktop watch not ended"));
    await refreshWatchStatus(runtime, bridge);
  };

  const changed = () => {
    const snap = runtime.getSnapshot();
    const unlocked = snap.phase === "unlocked";
    const announces = unlocked && snap.settings.notify && typeof Notification !== "undefined" && Notification.permission === "granted";
    if (announces !== active) {
      active = announces;
      bridge.active(announces);
    }
    if (!unlocked) {
      accounts = null;
      unlockedAt = 0;
      handed.clear();
      if (cleanup) clearTimeout(cleanup);
      cleanup = null;
      return;
    }
    if (!unlockedAt) {
      unlockedAt = Date.now();
      cleanup = setTimeout(() => {
        prune().catch(warnFailure("Mail: desktop watch not cleaned up"));
      }, 15_000);
    }
    if (snap.accounts !== accounts) {
      accounts = snap.accounts;
      sync().catch(warnFailure("Mail: desktop watch not synced"));
    }
  };
  runtime.subscribe(changed);
  changed();
}
