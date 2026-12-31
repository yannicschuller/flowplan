// "Neue Mails auf dem Server abrufen" in the browser (#1981,
// lib/mail-fetch.ts, /api/mail/fetch): switched on in the unlocked mail
// settings, one account's sign-in goes to the server. While mail is unlocked
// this keeps the two in step: a changed password is handed over again, an
// account that left the vault or became a shared mailbox is switched off.
import { useEffect, useSyncExternalStore } from "react";
import type { MailAccount } from "@/lib/mail-app/accounts";
import type { MailFetchStatus } from "@/lib/mail-fetch";
import { setServerMailUnread } from "@/lib/mail-unread";
import type { MailRuntime } from "./runtime";

let status: MailFetchStatus[] | null = null;
const listeners = new Set<() => void>();

function took(accounts: MailFetchStatus[]) {
  status = accounts;
  setServerMailUnread(accounts.filter((a) => a.state !== "auth"));
  for (const listener of listeners) listener();
}
async function request(body?: object): Promise<MailFetchStatus[]> {
  const response = await fetch("/api/mail/fetch", {
    method: body ? "POST" : "GET",
    cache: "no-store",
    credentials: "same-origin",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const answer = (await response.json().catch(() => ({}))) as { error?: string; accounts?: MailFetchStatus[] };
  if (!response.ok || !answer.accounts) throw new Error(answer.error || "");
  took(answer.accounts);
  return answer.accounts;
}

// Microsoft's sign-in for browsers ends after a day and changes with every
// use, so a second holder would lose it (docs/specs/mail.md).
export const fetchable = (account: MailAccount) => account.auth.kind === "password";
const signInOf = (account: MailAccount) =>
  account.auth.kind === "password" ? { accountId: account.id, host: account.imap.host, user: account.imap.user || account.email, password: account.auth.password } : null;

export async function setServerFetch(account: MailAccount, on: boolean) {
  const signIn = signInOf(account);
  await request(on && signIn ? { action: "on", ...signIn } : { action: "off", accountId: account.id });
}
export const setServerAttachments = (account: MailAccount, on: boolean, workspaceId: string) => request({ action: "attachments", accountId: account.id, on, ...(on ? { workspaceId } : {}) });
// The account was removed or shared.
export async function forgetServerFetch(accountId: string) {
  if (status && !status.some((a) => a.accountId === accountId)) return;
  await request({ action: "off", accountId });
}
export function forgetAllServerFetch() {
  took([]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
// null: not asked yet.
export function useServerFetch() {
  useEffect(() => {
    void request().catch(() => undefined);
  }, []);
  return useSyncExternalStore(subscribe, () => status, () => null);
}

const installed = new WeakSet<MailRuntime>();
export function installServerFetchSync(runtime: MailRuntime) {
  if (!runtime.boot.fetch || installed.has(runtime)) return;
  installed.add(runtime);
  // What was handed over since unlocking, to send only what changed; gone with the lock.
  const handed = new Map<string, string>();
  let lastAccounts: unknown = null;
  let lastPhase = "";
  let queue: Promise<unknown> = Promise.resolve();
  const sync = async (unlocked: boolean) => {
    const own = () => runtime.getSnapshot().accounts.filter((a) => !runtime.shareOf(a.id));
    const on = unlocked || !status ? await request() : status;
    for (const { accountId } of on) {
      if (runtime.getSnapshot().phase !== "unlocked") return;
      const account = own().find((a) => a.id === accountId);
      const signIn = account && signInOf(account);
      if (signIn) {
        const value = JSON.stringify(signIn);
        if (handed.get(accountId) === value) continue;
        await request({ action: "renew", ...signIn });
        handed.set(accountId, value);
        continue;
      }
      // Not in the vault: off, but only right after unlocking, when it was
      // just read. A tab open for longer may not know an account added
      // elsewhere.
      if (account || unlocked) await request({ action: "off", accountId });
    }
  };
  const changed = () => {
    const { phase, accounts } = runtime.getSnapshot();
    const unlocked = phase === "unlocked" && lastPhase !== "unlocked";
    if (phase === lastPhase && accounts === lastAccounts) return;
    lastPhase = phase;
    lastAccounts = accounts;
    if (phase !== "unlocked") return handed.clear();
    queue = queue.then(() => sync(unlocked)).catch(() => undefined);
  };
  runtime.subscribe(changed);
  changed();
}
