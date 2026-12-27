// The WOPI lock of a file (#1664), as the protocol wants it: one lock id per
// file, chosen by the office server, for 30 minutes from the last Lock or
// RefreshLock. While it holds, only requests that name it save. Nobody else
// in Flowplan is kept out by it: a new version uploaded meanwhile is a
// version of its own (lib/wopi.ts putFile).
//
// A lock is also the editing session: its `session` goes to
// replaceFileContent(), so all saves under it are one version. `version` is
// the file's version the office server works on.
//
// A file somebody has locked over WebDAV (#1663, lib/webdav-locks.ts) takes no
// lock here, and one locked here none there.
//
// Every operation runs in a transaction that takes turns per file.
import { one, id, lockFor, run, transaction } from "./db";

export const LOCK_MS = 30 * 60_000;
export type OfficeLock = { lock_id: string; session: string; version: number };
// The answer of an operation: done, or refused with the lock that holds
// ("" – none), which the office server gets in X-WOPI-Lock.
export type LockAnswer = { ok: true } | { ok: false; current: string };

// A file made new in Flowplan (lib/office-new.ts): what is saved in its
// first editing session takes the empty content's place.
export const NEW_FILE_SESSION = "office-new:";

export async function currentLock(fileId: string, now = Date.now()): Promise<OfficeLock | null> {
  const row = await one<OfficeLock>("SELECT lock_id,session,version FROM office_locks WHERE file_id=? AND expires_at>?", fileId, now);
  return row ? { ...row, version: Number(row.version) } : null;
}
// Locked over WebDAV, itself or with its folder. What the office server is
// told holds it (never the lock's token).
export const WEBDAV_LOCK = "flowplan-webdav";
export const heldOverWebdav = async (fileId: string, now = Date.now()) =>
  !!(await one("SELECT 1 FROM webdav_locks WHERE expires_at>? AND (resource=? OR (deep=1 AND resource=(SELECT 'p:'||page_id FROM files WHERE id=?))) LIMIT 1", now, `f:${fileId}`, fileId));
const inTurn = (fileId: string, work: () => Promise<LockAnswer>) =>
  transaction(async () => {
    await lockFor(`office:${fileId}`);
    return await work();
  });
const refused = (lock: OfficeLock | null): LockAnswer => ({ ok: false, current: lock?.lock_id ?? "" });
const extend = async (fileId: string, now: number, ms = LOCK_MS): Promise<LockAnswer> => {
  await run("UPDATE office_locks SET expires_at=? WHERE file_id=?", now + ms, fileId);
  return { ok: true };
};

// The editing session that starts now.
export async function newSession(fileId: string): Promise<string> {
  const file = await one<{ version: number; version_session: string | null }>("SELECT version,version_session FROM files WHERE id=?", fileId);
  return Number(file?.version) === 1 && file?.version_session?.startsWith(NEW_FILE_SESSION) ? file.version_session : id();
}
// Lock: takes it, or keeps it when it is held under the same id.
export const lockFile = (fileId: string, lockId: string, now = Date.now(), ms = LOCK_MS) =>
  inTurn(fileId, async () => {
    const held = await currentLock(fileId, now);
    if (held) return held.lock_id === lockId ? await extend(fileId, now, ms) : refused(held);
    if (await heldOverWebdav(fileId, now)) return { ok: false, current: WEBDAV_LOCK };
    const file = await one<{ version: number }>("SELECT version FROM files WHERE id=?", fileId);
    const session = await newSession(fileId);
    await run(
      "INSERT INTO office_locks(file_id,lock_id,session,version,expires_at) VALUES(?,?,?,?,?) ON CONFLICT(file_id) DO UPDATE SET lock_id=excluded.lock_id,session=excluded.session,version=excluded.version,expires_at=excluded.expires_at",
      fileId,
      lockId,
      session,
      Number(file?.version ?? 1),
      now + ms,
    );
    return { ok: true };
  });
export const refreshLock = (fileId: string, lockId: string, now = Date.now()) =>
  inTurn(fileId, async () => {
    const held = await currentLock(fileId, now);
    return held?.lock_id === lockId ? await extend(fileId, now) : refused(held);
  });
export const unlockFile = (fileId: string, lockId: string, now = Date.now()) =>
  inTurn(fileId, async () => {
    const held = await currentLock(fileId, now);
    if (held?.lock_id !== lockId) return refused(held);
    await run("DELETE FROM office_locks WHERE file_id=?", fileId);
    return { ok: true };
  });
// UnlockAndRelock: another id in one step; the editing session goes on.
export const relockFile = (fileId: string, lockId: string, oldId: string, now = Date.now()) =>
  inTurn(fileId, async () => {
    const held = await currentLock(fileId, now);
    if (held?.lock_id !== oldId) return refused(held);
    await run("UPDATE office_locks SET lock_id=?,expires_at=? WHERE file_id=?", lockId, now + LOCK_MS, fileId);
    return { ok: true };
  });
// After a save: the version the office server has now.
export const noteSaved = (fileId: string, session: string, version: number) => run("UPDATE office_locks SET version=? WHERE file_id=? AND session=?", version, fileId, session);
