// App passwords for folders over WebDAV (#1663): made in the settings, shown
// once, only a hash is stored. Each opens the chosen spaces (or all), to read
// or to read and write, never more than the person may themselves, until it
// expires or is revoked. The account's own password opens nothing here.
//
// A request signs in with HTTP Basic. The password alone says who it is (as
// for CalDAV, lib/caldav.ts): 192 random bits, found by its hash, so the user
// name is only for the client and nothing can be guessed. Wrong ones are
// counted per address all the same, noted for the administration and
// answered with 429 beyond a limit; a right password is never kept out by
// the wrong ones of a neighbour behind the same address.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { appUrl, HttpError } from "./auth";
import { clientAddress } from "./client-address";
import { all, id, lockFor, one, run } from "./db";
import { reserveAttempt } from "./local-auth";
import { limitKey, securityEvent } from "./security-events";
import type { Identity, User } from "./types";
import { instanceSettings } from "./instance-settings";
import { MAX_WEBDAV_PASSWORDS, WEBDAV_NAME_MAX, webdavAddress, type WebdavScope, type WebdavSettings } from "./webdav-shared";
import { webdavSpaces } from "./webdav-tree";

export const WEBDAV_OFF = "Ordner über WebDAV sind in dieser Instanz ausgeschaltet.";
export const WEBDAV_SPACE = "Diesen Bereich gibt es über WebDAV nicht.";
const TOO_MANY = "Höchstens 20 App-Passwörter pro Person."; // MAX_WEBDAV_PASSWORDS
const REFUSED_LIMIT = 30;
const REFUSED_WINDOW = 15 * 60_000;

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const webdavOn = async () => (await instanceSettings()).webdav;

const input = z.object({
  name: z.string().trim().min(1).max(WEBDAV_NAME_MAX),
  scope: z.enum(["read", "write"]),
  // null: every space, also those that come later.
  spaces: z.array(z.uuid()).min(1).max(500).nullable(),
  days: z.number().int().min(1).max(3650).nullable().optional(),
});
// The command webdav.create, in its transaction.
export async function createWebdavPassword(user: Identity, raw: unknown) {
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar.");
  // A credential of its own would outlive the API token (as for CalDAV).
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (!(await webdavOn())) throw new HttpError(409, WEBDAV_OFF);
  const { name, scope, spaces, days } = input.parse(raw);
  const known = new Set((await webdavSpaces(user)).map((s) => s.id));
  if (spaces?.some((s) => !known.has(s))) throw new HttpError(404, WEBDAV_SPACE);
  await lockFor(`webdav-passwords:${user.id}`);
  if (Number((await one<{ n: number }>("SELECT COUNT(*) n FROM webdav_passwords WHERE user_id=?", user.id))?.n || 0) >= MAX_WEBDAV_PASSWORDS) throw new HttpError(409, TOO_MANY);
  const password = randomBytes(24).toString("base64url"),
    row = id(),
    now = Date.now();
  await run(
    "INSERT INTO webdav_passwords(id,user_id,name,token_hash,scope,spaces,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)",
    row,
    user.id,
    name,
    hash(password),
    scope,
    spaces ? JSON.stringify([...new Set(spaces)]) : null,
    now,
    days ? now + days * 86_400_000 : null,
  );
  securityEvent("account.webdav_created", { actorId: user.id, detail: `${scope} ${spaces ? `${new Set(spaces).size} spaces` : "all spaces"} ${name}` });
  return { id: row, password, username: user.email || user.name, address: webdavAddress(appUrl()) };
}
// webdav.revoke: at once, with its locks.
export async function revokeWebdavPassword(user: Identity, passwordId: unknown) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if ((await run("DELETE FROM webdav_passwords WHERE id=? AND user_id=?", z.string().parse(passwordId), user.id)).changes) securityEvent("account.webdav_revoked", { actorId: user.id });
}

// The administration's overview (#1996, lib/security-admin.ts): per person how
// many are in use and when one was last used, nothing of the passwords.
export async function webdavPasswordOwners(now = Date.now()) {
  return (
    await all<{ id: string; name: string; email: string; n: number; used: number | null }>(
      `SELECT u.id,u.name,u.email,COUNT(*) n,MAX(w.last_used_at) used FROM webdav_passwords w JOIN users u ON u.id=w.user_id
       WHERE w.expires_at IS NULL OR w.expires_at>? GROUP BY u.id,u.name,u.email ORDER BY COALESCE(MAX(w.last_used_at),0) DESC,u.name,u.id LIMIT 200`,
      now,
    )
  ).map((r) => ({ userId: r.id, owner: r.name, email: r.email, count: Number(r.n), lastUsedAt: r.used === null ? null : Number(r.used) }));
}
// All of a person's, expired ones too: at once, with their locks.
export const revokeWebdavPasswordsOf = async (userId: string) => (await run("DELETE FROM webdav_passwords WHERE user_id=?", userId)).changes;

type Row = { id: string; name: string; scope: WebdavScope; spaces: string | null; created_at: number; expires_at: number | null; last_used_at: number | null };
const chosen = (row: { spaces: string | null }) => (row.spaces === null ? null : (JSON.parse(row.spaces) as string[]));
export async function webdavSettings(user: Identity): Promise<WebdavSettings> {
  const spaces = user.demo ? [] : await webdavSpaces(user);
  const names = new Map(spaces.map((s) => [s.id, s.name]));
  const rows = await all<Row>("SELECT id,name,scope,spaces,created_at,expires_at,last_used_at FROM webdav_passwords WHERE user_id=? ORDER BY created_at DESC,id", user.id);
  return {
    on: await webdavOn(),
    address: webdavAddress(appUrl()),
    username: user.email || user.name,
    passwords: rows.map((r) => ({
      id: r.id,
      name: r.name,
      scope: r.scope,
      spaces: chosen(r)?.flatMap((s) => names.get(s) ?? []) ?? null,
      createdAt: Number(r.created_at),
      expiresAt: r.expires_at === null ? null : Number(r.expires_at),
      lastUsedAt: r.last_used_at === null ? null : Number(r.last_used_at),
    })),
    spaces: spaces.map((s) => ({ id: s.id, name: s.name, workspace: s.workspace })),
  };
}

export type WebdavAccess = { passwordId: string; user: Identity; write: boolean; spaces: Set<string> | null };
// Who a request comes from; null: nobody was named. Refused with 401 or 429.
export async function webdavAccess(headers: Headers): Promise<WebdavAccess | null> {
  const basic = /^Basic\s+([A-Za-z0-9+/=_-]{1,2000})\s*$/i.exec(headers.get("authorization") || "");
  if (!basic) return null;
  const decoded = Buffer.from(basic[1], "base64").toString("utf8");
  const password = decoded.slice(decoded.indexOf(":") + 1);
  // Clients ask without a password first (Windows sends an empty one).
  if (!password) return null;
  const now = Date.now();
  const row = await one<User & Pick<Row, "scope" | "spaces" | "last_used_at"> & { password_id: string }>(
    `SELECT u.*,w.id password_id,w.scope,w.spaces,w.last_used_at FROM webdav_passwords w JOIN users u ON u.id=w.user_id
     WHERE w.token_hash=? AND (w.expires_at IS NULL OR w.expires_at>?) AND u.disabled=0 AND u.demo_until IS NULL`,
    hash(password),
    now,
  );
  if (!row) return await refused(headers);
  // For the overview, at most once a minute.
  if (!row.last_used_at || now - Number(row.last_used_at) > 60_000) await run("UPDATE webdav_passwords SET last_used_at=? WHERE id=?", now, row.password_id);
  const spaces = chosen(row);
  return {
    passwordId: row.password_id,
    write: row.scope === "write",
    spaces: spaces && new Set(spaces),
    // As with an API token: no groups of the sign-in, never an administrator,
    // nothing behind a PIN or a protection password, no rights of a call.
    user: { id: row.id, name: row.name, email: row.email, disabled: row.disabled, created_at: row.created_at, avatar: row.avatar, demo_until: null, demo: false, groups: [], isAdmin: false, apiScope: row.scope },
  };
}
async function refused(headers: Headers): Promise<never> {
  const address = clientAddress(headers);
  if (address) {
    const attempt = await reserveAttempt([{ key: `webdav:${await limitKey("webdav", address)}`, limit: REFUSED_LIMIT, windowMs: REFUSED_WINDOW }]);
    if (!attempt) throw new HttpError(429, "Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.");
    await attempt.failed();
  }
  securityEvent("webdav.refused", { headers });
  throw new HttpError(401, "Das App-Passwort ist ungültig, abgelaufen oder widerrufen.");
}

// With the reminders' round (lib/scheduling/reminders.ts).
export async function webdavRound(now = Date.now()) {
  await run("DELETE FROM webdav_locks WHERE expires_at<?", now);
  await run("DELETE FROM webdav_scratch WHERE updated_at<?", now - 86_400_000);
  await run("DELETE FROM webdav_aside WHERE at<?", now - 3_600_000);
}
