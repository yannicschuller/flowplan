// Unlocking a journal's PIN or a space of protected pages with Face ID,
// Touch ID or the fingerprint in the iPhone, iPad and Android app
// (docs/content/docs/journal.md, encrypted-spaces.md). Its web view has no
// WebAuthn, so the passkey way (modules/auth/local-auth.ts passkeyUnlock) does not
// work there. Instead the page makes a random 32-byte secret, the app keeps
// it in the keychain / Keystore behind the biometrics
// (window.FlowplanApp.biometricUnlock, modules/ui/app-biometric.ts) and the
// instance keeps only its SHA-256 – one key per session (app_unlock_keys).
//
// - Setting it up needs the lock's own secret: the PIN (only whoever set it,
//   as with the passkey) or the space's protection password, checked under
//   their usual limits. Each journal or space the key opens is added that
//   way (targets); a new PIN or protection password takes it away again.
// - The key belongs to the session it was set up in: signing that session
//   out (here, "Sign out everywhere", a password change …) ends it, and a
//   new sign-in sets it up afresh. Settings → Konto & Sicherheit lists the
//   keys and removes them.
// - Unlocking sends the secret; it is compared in constant time, failures
//   count against the limits of confirming a step (never against a PIN's),
//   and then exactly what the passkey does happens.
// - Never with an API token.
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { all, one, run } from "@/modules/platform/db";
import { sessionUnlockKey } from "./auth";
import { HttpError } from "@/modules/platform/http-error";
import { deviceName } from "@/modules/shared/device-name";
import type { Identity } from "@/modules/shared/types";

export type AppUnlockTarget = { kind: "journal" | "space"; id: string };
export type AppUnlockInfo = { allowed: boolean; key: boolean; ready: boolean };

const SECRET = /^[A-Za-z0-9_-]{43}$/;
// Keys per person (sessions in apps), and journals and spaces per key.
export const MAX_APP_UNLOCK_KEYS = 20;
export const MAX_APP_UNLOCK_TARGETS = 200;

export const APP_UNLOCK_SESSION_ONLY = "Nur in der App mit deiner Anmeldung möglich.";
export const APP_UNLOCK_NO_KEY = "In dieser App ist das Entsperren mit Biometrie noch nicht eingerichtet.";

const appUnlockSecret = z.string().regex(SECRET);
export const isAppUnlockSecret = (value: z.JSONType | undefined): value is string => appUnlockSecret.safeParse(value).success;
// What the instance keeps: SHA-256 of the secret's text, base64url (the
// browser sends it as the verifier when setting up).
export const appUnlockVerifier = (secret: string) => createHash("sha256").update(secret, "utf8").digest("base64url");
const targetKey = (target: AppUnlockTarget) => `${target.kind}:${target.id}`;

type Row = { id: string; user_id: string; session_key: string; secret_hash: string; label: string; targets: string; created_at: number; last_used_at: number | null };
const targetsOf = (row: Pick<Row, "targets">) => {
  try {
    const list = JSON.parse(row.targets) as unknown;
    return Array.isArray(list) ? list.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
};

function sessionKey(user: Identity) {
  if (!user.unlockKey || user.apiScope) throw new HttpError(403, APP_UNLOCK_SESSION_ONLY);
  return user.unlockKey;
}
async function rowOf(user: Identity) {
  if (!user.unlockKey || user.apiScope) return undefined;
  return await one<Row>("SELECT * FROM app_unlock_keys WHERE user_id=? AND session_key=?", user.id, user.unlockKey);
}

// The keys whose session is gone go: signed out, expired, ended elsewhere.
export async function pruneAppUnlockKeys(userId: string, now = Date.now()) {
  const live = new Set(
    (await all<{ token: string }>("SELECT token FROM sessions WHERE user_id=? AND expires>?", userId, now)).map((s) => sessionUnlockKey(s.token)),
  );
  for (const row of await all<{ id: string; session_key: string }>("SELECT id,session_key FROM app_unlock_keys WHERE user_id=?", userId))
    if (!live.has(row.session_key)) await run("DELETE FROM app_unlock_keys WHERE id=?", row.id);
}

// What a lock screen offers: `allowed` – this lock may open this way for the
// person (the caller decides: the PIN's setter, a space with a password);
// `key` – this session has a key; `ready` – it opens this lock.
export async function appUnlockInfo(user: Identity, target: AppUnlockTarget, allowed: boolean): Promise<AppUnlockInfo> {
  if (!allowed || !user.unlockKey || user.apiScope) return { allowed: false, key: false, ready: false };
  const row = await rowOf(user);
  return { allowed: true, key: !!row, ready: !!row && targetsOf(row).includes(targetKey(target)) };
}

// After the lock's own secret was checked (the caller does that, under
// its limits): the key of this session opens `target` from now on. With a
// verifier the session's key is (re)made – a new secret on the device
// replaces the old one and everything it opened. Without one the session
// must already have a key (409 otherwise: the app makes one).
export async function registerAppUnlock(user: Identity, target: AppUnlockTarget, verifier: string | undefined, agent: string, now = Date.now()) {
  const key = sessionKey(user);
  if (verifier !== undefined && !SECRET.test(verifier)) throw new HttpError(400, "Ungültiger Schlüssel.");
  let row = await rowOf(user);
  if (!verifier && !row) throw new HttpError(409, APP_UNLOCK_NO_KEY);
  if (verifier && (!row || !same(row.secret_hash, verifier))) {
    await pruneAppUnlockKeys(user.id, now);
    if (row) await run("DELETE FROM app_unlock_keys WHERE id=?", row.id);
    // The oldest keys make room.
    await run(
      `DELETE FROM app_unlock_keys WHERE user_id=? AND id NOT IN (
         SELECT id FROM app_unlock_keys WHERE user_id=? ORDER BY COALESCE(last_used_at,created_at) DESC LIMIT ?)`,
      user.id,
      user.id,
      MAX_APP_UNLOCK_KEYS - 1,
    );
    const name = deviceName(agent);
    const label = [name.app || name.browser, name.system].filter(Boolean).join(" · ").slice(0, 100);
    const id = randomUUID();
    await run(
      "INSERT INTO app_unlock_keys(id,user_id,session_key,secret_hash,label,targets,created_at,last_used_at) VALUES(?,?,?,?,?,?,?,?)",
      id,
      user.id,
      key,
      verifier,
      label,
      "[]",
      now,
      null,
    );
    row = (await one<Row>("SELECT * FROM app_unlock_keys WHERE id=?", id))!;
  }
  const targets = targetsOf(row!).filter((t) => t !== targetKey(target));
  targets.push(targetKey(target));
  await run("UPDATE app_unlock_keys SET targets=? WHERE id=?", JSON.stringify(targets.slice(-MAX_APP_UNLOCK_TARGETS)), row!.id);
  return { id: row!.id };
}

function same(storedVerifier: string, verifier: string) {
  const a = Buffer.from(storedVerifier, "base64url"),
    b = Buffer.from(verifier, "base64url");
  return a.length === 32 && b.length === 32 && timingSafeEqual(a, b);
}

// Whether `secret` is this session's key and opens `target` – the route
// counts a false against the limits of confirming a step.
export async function checkAppUnlock(user: Identity, target: AppUnlockTarget, secret: z.JSONType | undefined, now = Date.now()) {
  sessionKey(user);
  if (!isAppUnlockSecret(secret)) return false;
  const row = await rowOf(user);
  // Computed either way: no key answers no sooner than a wrong one.
  const ok = same(row?.secret_hash ?? appUnlockVerifier("-".repeat(43)), appUnlockVerifier(secret));
  if (!row || !ok || !targetsOf(row).includes(targetKey(target))) return false;
  await run("UPDATE app_unlock_keys SET last_used_at=? WHERE id=?", now, row.id);
  return true;
}

// A new PIN or protection password (or none): no key opens that lock any
// more until it is set up again with the new one.
export async function dropAppUnlockTarget(target: AppUnlockTarget) {
  const key = targetKey(target);
  for (const row of await all<Pick<Row, "id" | "targets">>("SELECT id,targets FROM app_unlock_keys WHERE targets LIKE ?", `%${JSON.stringify(key).slice(1, -1)}%`)) {
    const targets = targetsOf(row);
    if (targets.includes(key)) await run("UPDATE app_unlock_keys SET targets=? WHERE id=?", JSON.stringify(targets.filter((t) => t !== key)), row.id);
  }
}

// Settings → Konto & Sicherheit: the person's keys, this session's marked.
export async function listAppUnlockKeys(user: Identity, now = Date.now()) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  await pruneAppUnlockKeys(user.id, now);
  return (await all<Row>("SELECT * FROM app_unlock_keys WHERE user_id=? ORDER BY created_at DESC", user.id)).map((row) => ({
    id: row.id,
    label: row.label,
    createdAt: Number(row.created_at),
    lastUsedAt: row.last_used_at === null ? null : Number(row.last_used_at),
    locks: targetsOf(row).length,
    current: !!user.unlockKey && row.session_key === user.unlockKey,
  }));
}
export async function removeAppUnlockKey(user: Identity, input: z.JSONType | undefined) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  const id = z.string().min(1).safeParse(input).data;
  if (!id) throw new HttpError(400, "Ungültige Anfrage.");
  await run("DELETE FROM app_unlock_keys WHERE id=? AND user_id=?", id, user.id);
}
