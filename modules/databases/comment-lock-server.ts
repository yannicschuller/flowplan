// The server's side of "Kommentare nach dem Absenden nicht mehr änderbar"
// (#1090, modules/databases/comment-lock.ts).
import { nowText, run } from "@/modules/platform/db";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { commentsLockedBy } from "./comment-lock";
import { isGuest, memberRole } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";

// Whether a comment can't be changed: stamped (locked_at – written in a
// locked database or there when the setting was switched on; wherever its
// record lives now, and also after the setting is off again), or a
// record's comment in a database with the setting on (a record moved in
// from elsewhere).
// Replies to requesters and their answers (#1093) are always locked.
export async function commentLocked(pageId: string, comment: { row_id: string | null; locked_at?: string | null; kind?: string | null }) {
  if (comment.locked_at || comment.kind === "external_reply" || comment.kind === "external_answer") return true;
  return !!comment.row_id && commentsLockedBy(await databaseSettings(pageId));
}
// Stamps the record comments of a database whose setting was switched on;
// switching it off stamps nothing off (tamper-proof history).
export async function stampLockedComments(pageId: string) {
  await run("UPDATE comments SET locked_at=? WHERE page_id=? AND row_id IS NOT NULL AND locked_at IS NULL", nowText(), pageId);
}
// The stamp for a new comment.
export async function lockStampFor(pageId: string, rowId: string | null) {
  return rowId && commentsLockedBy(await databaseSettings(pageId)) ? nowText() : null;
}
// Who may remove such a comment: the workspace's owners (not guests).
export async function mayRemoveComments(user: Identity, workspaceId: string) {
  return (await memberRole(user, workspaceId)) === "owner" && !(await isGuest(user, workspaceId));
}
