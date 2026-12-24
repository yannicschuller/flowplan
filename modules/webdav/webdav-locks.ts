// Locks of folders over WebDAV (#1663), class 2 of RFC 4918: exclusive and
// shared, on a file or on a folder with everything below it, an hour at most
// and renewed by the client. A change over WebDAV of something locked needs
// the lock's token in "If" from the person who took it, else 423.
//
// Nobody else in Flowplan is kept out: a version uploaded in the app
// meanwhile is a version of its own, as with an office session. Only the two
// kinds of lock know each other: a file open in the office editor
// (modules/office/office-locks.ts) is locked here, and one locked here does not open for
// editing there. Both take turns per file (lockFor).
import { randomUUID } from "node:crypto";
import { all, lockFor, one, run, sql, transaction } from "@/modules/platform/db";
import { currentLock } from "@/modules/office/office-locks";

export const LOCK_SECONDS = 3600;
export const TOKEN_PREFIX = "opaquelocktoken:";
export type DavLock = { token: string; password_id: string; user_id: string; resource: string; shared: number; deep: number; owner: string; href: string; expires_at: number };
export const fileKey = (id: string) => `f:${id}`;
export const folderLockKey = (id: string) => `p:${id}`;
export const scratchKey = (userId: string, path: string) => `s:${userId}:${path}`;

const SELECT = "SELECT l.*,w.user_id FROM webdav_locks l JOIN webdav_passwords w ON w.id=l.password_id WHERE l.expires_at>?";
// The locks on `resource` itself and those on a folder above it that reach
// down (`above`: from its folder upwards).
export async function locksOver(resource: string, above: string[], now = Date.now()): Promise<DavLock[]> {
  return await all<DavLock>(`${SELECT} AND (l.resource=? OR (l.deep=1 AND l.resource IN ${sql.jsonValues()})) ORDER BY l.token`, now, resource, JSON.stringify(above));
}
// Every lock on one of these.
export const locksOn = async (resources: string[], now = Date.now()) =>
  resources.length ? await all<DavLock>(`${SELECT} AND l.resource IN ${sql.jsonValues()} ORDER BY l.token`, now, JSON.stringify(resources)) : [];
// The files among these the office editor has open.
export const officeLocked = async (fileIds: string[], now = Date.now()) =>
  fileIds.length ? new Set((await all<{ file_id: string }>(`SELECT file_id FROM office_locks WHERE expires_at>? AND file_id IN ${sql.jsonValues()}`, now, JSON.stringify(fileIds))).map((r) => r.file_id)) : new Set<string>();

export type LockWish = { resource: string; above: string[]; below: string[]; fileId: string | null; passwordId: string; shared: boolean; deep: boolean; owner: string; href: string; seconds: number };
// Takes a lock; null: something stands in the way. `below`: what a folder's
// lock would reach.
export const takeLock = (wish: LockWish, now = Date.now()): Promise<string | null> =>
  transaction(async () => {
    await lockFor(wish.fileId ? `office:${wish.fileId}` : `webdav-lock:${wish.resource}`);
    const held = [...(await locksOver(wish.resource, wish.above, now)), ...(wish.deep ? await locksOn(wish.below, now) : [])];
    if (held.some((l) => !wish.shared || !l.shared)) return null;
    if (wish.fileId && (await currentLock(wish.fileId, now))) return null;
    const token = randomUUID();
    await run(
      "INSERT INTO webdav_locks(token,password_id,resource,shared,deep,owner,href,expires_at) VALUES(?,?,?,?,?,?,?,?)",
      token,
      wish.passwordId,
      wish.resource,
      wish.shared ? 1 : 0,
      wish.deep ? 1 : 0,
      wish.owner,
      wish.href,
      now + wish.seconds * 1000,
    );
    return token;
  });
export const renewLock = (token: string, seconds: number, now = Date.now()) => run("UPDATE webdav_locks SET expires_at=? WHERE token=?", now + seconds * 1000, token);
export const dropLock = (token: string) => run("DELETE FROM webdav_locks WHERE token=?", token);
export const dropLocksOf = (resources: string[]) => run(`DELETE FROM webdav_locks WHERE resource IN ${sql.jsonValues()}`, JSON.stringify(resources));
export const lockWithToken = async (token: string, now = Date.now()) => await one<DavLock>(`${SELECT} AND l.token=?`, now, token);

// "Timeout: Infinite, Second-4100000000": the first that is understood.
export function lockSeconds(header: string | null) {
  for (const part of (header || "").split(",")) {
    const seconds = /^\s*Second-(\d{1,10})\s*$/i.exec(part);
    if (seconds) return Math.min(LOCK_SECONDS, Math.max(1, Number(seconds[1])));
    if (/^\s*Infinite\s*$/i.test(part)) return LOCK_SECONDS;
  }
  return LOCK_SECONDS;
}

// ---- The "If" header (RFC 4918, 10.4) ----

export type IfCondition = { not: boolean; token: string } | { not: boolean; etag: string };
export type IfList = { resource: string | null; conditions: IfCondition[] };
// null: not to be understood (400).
export function parseIf(header: string): IfList[] | null {
  if (header.length > 16_384) return null;
  const lists: IfList[] = [];
  let resource: string | null = null,
    at = 0;
  const skip = () => {
    while (/\s/.test(header[at] ?? "")) at++;
  };
  const upTo = (close: string) => {
    const end = header.indexOf(close, at + 1);
    if (end < 0) return null;
    const value = header.slice(at + 1, end);
    at = end + 1;
    return value;
  };
  for (skip(); at < header.length; skip()) {
    if (header[at] === "<") {
      const tag = upTo(">");
      if (tag === null) return null;
      resource = tag;
      continue;
    }
    if (header[at] !== "(") return null;
    at++;
    const conditions: IfCondition[] = [];
    for (skip(); header[at] !== ")"; skip()) {
      const not = /^not\b/i.test(header.slice(at, at + 4));
      if (not) {
        at += 3;
        skip();
      }
      if (header[at] === "<") {
        const token = upTo(">");
        if (token === null) return null;
        conditions.push({ not, token });
      } else if (header[at] === "[") {
        const etag = upTo("]");
        if (etag === null) return null;
        conditions.push({ not, etag });
      } else return null;
    }
    at++;
    if (!conditions.length) return null;
    lists.push({ resource, conditions });
  }
  return lists.length ? lists : null;
}
export const lockTokens = (lists: IfList[] | null) =>
  new Set((lists || []).flatMap((l) => l.conditions).flatMap((c) => ("token" in c && c.token.startsWith(TOKEN_PREFIX) ? [c.token.slice(TOKEN_PREFIX.length)] : [])));
