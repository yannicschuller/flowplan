// Who holds a file for editing. Two kinds of lock exist: the office server's
// (#1664, modules/office/office-locks.ts) and a network drive's (#1663,
// modules/webdav/webdav-locks.ts). Neither keeps anybody else out, but a file held
// by one takes no lock of the other: both ask here, inside a transaction
// that holds the file's turn.
import { all, lockFor, one, sql } from "@/modules/platform/db";

// What a network drive's lock is on (webdav_locks.resource).
const FILE = "f:";
const FOLDER = "p:";
export const fileKey = (id: string) => `${FILE}${id}`;
export const folderLockKey = (id: string) => `${FOLDER}${id}`;

// Both kinds of lock take turns per file.
export const fileLockTurn = (fileId: string) => lockFor(`office:${fileId}`);

// The files among these the office editor has open.
export const officeLocked = async (fileIds: string[], now = Date.now()) =>
  fileIds.length ? new Set((await all<{ file_id: string }>(`SELECT file_id FROM office_locks WHERE expires_at>? AND file_id IN ${sql.jsonValues()}`, now, JSON.stringify(fileIds))).map((r) => r.file_id)) : new Set<string>();
// Locked over WebDAV, itself or with its folder.
export const heldOverWebdav = async (fileId: string, now = Date.now()) =>
  !!(await one(`SELECT 1 FROM webdav_locks WHERE expires_at>? AND (resource=? OR (deep=1 AND resource=(SELECT '${FOLDER}'||page_id FROM files WHERE id=?))) LIMIT 1`, now, fileKey(fileId), fileId));
