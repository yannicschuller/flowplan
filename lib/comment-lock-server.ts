// The server's side of "Kommentare nach dem Absenden nicht mehr änderbar"
// (#1090, lib/comment-lock.ts).
import { databaseSettings } from "./database-settings";
import { commentsLockedBy } from "./comment-lock";
import { isGuest, memberRole } from "./permissions";
import type { Identity } from "./types";

// A record's comment (row_id set) in a database with the setting on.
export async function commentLocked(pageId: string, rowId: string | null | undefined) {
  return !!rowId && commentsLockedBy(await databaseSettings(pageId));
}
// Who may remove such a comment: the workspace's owners (not guests).
export async function mayRemoveComments(user: Identity, workspaceId: string) {
  return (await memberRole(user, workspaceId)) === "owner" && !(await isGuest(user, workspaceId));
}
