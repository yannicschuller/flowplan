// "Neue Mails im Hintergrund prüfen (nur auf diesem Gerät)" in the iPhone,
// iPad and Android app (docs/specs/mail.md, "Background check in the app"):
// the mail client hands the app one account's IMAP sign-in, once, over the
// app's bridge (window.FlowplanApp.mailWatch, flowplan-app
// src/bridge-script.ts); the app keeps it on the device and checks the inbox
// itself. Nothing of it passes the instance. Pure, for
// tests/mail-app-watch.test.ts.
//
// The handover has the same shape as the desktop app's:
//   { accountId, label, host, port, tls, user,
//     auth: { kind: "password", password }
//         | { kind: "oauth", refreshToken, tokenEndpoint, clientId, scope },
//     revision }
// revision: a hash of the rest, so the page sees whether the app's copy is
// current without the app answering a secret.
import type { MailAccount } from "./accounts";
import { providerEndpoints } from "@/lib/mail/oauth";

export type WatchAuth =
  | { kind: "password"; password: string }
  | { kind: "oauth"; refreshToken: string; tokenEndpoint: string; clientId: string; scope: string };

export type WatchPayload = {
  accountId: string;
  label: string;
  host: string;
  port: number;
  tls: true;
  user: string;
  auth: WatchAuth;
  revision: string;
};

export type WatchStatus = {
  available: boolean;
  // The app's notification permission.
  permission: "granted" | "denied" | "undetermined" | string;
  accounts: { accountId: string; revision: string; checkedAt: number | null; error: string | null }[];
};

export type WatchAnswer = { ok: boolean; error?: string; permission?: string } & Partial<WatchStatus>;

export type AppMailWatch = {
  version: number;
  status(): Promise<WatchAnswer>;
  watch(account: WatchPayload): Promise<WatchAnswer>;
  unwatch(accountId: string): Promise<WatchAnswer>;
  unwatchAll(): Promise<WatchAnswer>;
  quiet(quiet: { dndUntil: number | null; quiet: { from: number; to: number; timeZone: string } | null }): Promise<WatchAnswer>;
};

// The app's bridge, when this page runs in an app that can (version 1).
export function appMailWatch(host: unknown = typeof window === "undefined" ? undefined : window): AppMailWatch | null {
  const bridge = (host as { FlowplanApp?: { mailWatch?: Partial<AppMailWatch> } } | undefined)?.FlowplanApp?.mailWatch;
  if (!bridge || bridge.version !== 1) return null;
  for (const name of ["status", "watch", "unwatch", "unwatchAll", "quiet"] as const) if (typeof bridge[name] !== "function") return null;
  return bridge as AppMailWatch;
}

// What the app needs of an account (without the revision). Null for an
// account it cannot check: OAuth without the instance's client id.
export function watchFields(account: MailAccount, oauthClientId: string | null): Omit<WatchPayload, "revision"> | null {
  let auth: WatchAuth;
  if (account.auth.kind === "password") auth = { kind: "password", password: account.auth.password };
  else {
    if (!oauthClientId) return null;
    const endpoints = providerEndpoints(account.auth.provider);
    auth = { kind: "oauth", refreshToken: account.auth.refreshToken, tokenEndpoint: endpoints.tokenUrl, clientId: oauthClientId, scope: endpoints.scope };
  }
  return { accountId: account.id, label: account.label || account.email, host: account.imap.host, port: account.imap.port, tls: true, user: account.imap.user, auth };
}

const base64Url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

// SHA-256 of the fields in a fixed order, base64url, 43 characters.
export async function watchRevision(fields: Omit<WatchPayload, "revision">): Promise<string> {
  const a = fields.auth;
  const canonical = JSON.stringify([
    fields.accountId,
    fields.label,
    fields.host,
    fields.port,
    fields.user,
    a.kind,
    a.kind === "password" ? a.password : [a.refreshToken, a.tokenEndpoint, a.clientId, a.scope],
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return base64Url(new Uint8Array(digest));
}

export async function watchPayload(account: MailAccount, oauthClientId: string | null): Promise<WatchPayload | null> {
  const fields = watchFields(account, oauthClientId);
  return fields ? { ...fields, revision: await watchRevision(fields) } : null;
}

// What to tell the app after a change in the vault: inboxes it watches whose
// account is gone (unwatch), and those whose sign-in changed (hand over
// again).
export function watchChanges(watched: WatchStatus["accounts"], current: { accountId: string; revision: string | null }[]) {
  const byId = new Map(current.map((c) => [c.accountId, c.revision]));
  const unwatch: string[] = [];
  const renew: string[] = [];
  for (const entry of watched) {
    if (!byId.has(entry.accountId)) unwatch.push(entry.accountId);
    else {
      const revision = byId.get(entry.accountId);
      // null: the account can no longer be checked in the app.
      if (revision === null) unwatch.push(entry.accountId);
      else if (revision !== entry.revision) renew.push(entry.accountId);
    }
  }
  return { unwatch, renew };
}

// "Nicht stören" for the app, from the person's own status
// (GET /api/chat/status, lib/chat-presence.ts OwnStatus).
export function quietReport(status: unknown): { dndUntil: number | null; quiet: { from: number; to: number; timeZone: string } | null } {
  const s = (status ?? {}) as { dndUntil?: unknown; quiet?: unknown };
  const dndUntil = typeof s.dndUntil === "number" && Number.isFinite(s.dndUntil) ? s.dndUntil : null;
  const q = s.quiet as { from?: unknown; to?: unknown; timeZone?: unknown } | null | undefined;
  const quiet = q && typeof q.from === "number" && typeof q.to === "number" ? { from: q.from, to: q.to, timeZone: typeof q.timeZone === "string" ? q.timeZone : "UTC" } : null;
  return { dndUntil, quiet };
}

// The app's last word on an account, in the person's words.
export function watchErrorKey(error: string | null | undefined): "auth" | "network" | "host" | "certificate" | "other" | null {
  if (!error) return null;
  if (error === "auth" || error === "network" || error === "host" || error === "certificate") return error;
  return "other";
}
