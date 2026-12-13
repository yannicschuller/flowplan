// A notification about a page behind a PIN its recipient has not entered shows
// only a notice (inbox, desktop feed, push, e-mail, chat apps). It sits with
// the notifications that ask it; modules/page-locks/page-locks.ts re-exports it
// for its other callers.
import { isNotNull, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { journalSettingsTable } from "@/modules/platform/db-schema/journal-settings";
import { journalLocked } from "@/modules/workspaces/page-lock-check";
import { anyProtected } from "@/modules/workspaces/protected-tree";
import type { Identity, Page } from "@/modules/shared/types";

// A notification about a page behind a PIN its recipient has not entered
// shows only this instead of its text (inbox, desktop feed, push, e-mail,
// chat apps): its text may quote a record or a task from there. Security
// notices (wrong PINs, a reset PIN) keep their text.
export const LOCKED_NOTICE = "Dieses Journal ist gesperrt.";
export async function lockedNotification() {
  // Without any PIN or protected page on the instance nothing is checked.
  // A notification never comes with a session: those about protected
  // pages (#950) always show only this notice.
  const [pin] = await orm.select({ one: sql<number>`1` }).from(journalSettingsTable).where(isNotNull(journalSettingsTable.lock_hash)).limit(1);
  if (!pin && !(await anyProtected())) return async () => false;
  const known = new Map<string, boolean>();
  return async (n: { user_id?: string; page_id: string | null; kind: string | null }, userId = n.user_id || "") => {
    if (!n.page_id || n.kind === "security" || n.kind === "incident") return false;
    const key = `${userId}:${n.page_id}`;
    if (!known.has(key)) {
      // Raw: read as a Page.
      const page = await one<Page>("SELECT * FROM pages WHERE id=?", n.page_id);
      const recipient: Identity = { id: userId, name: "", email: "", disabled: 0, created_at: "", groups: [], isAdmin: false };
      known.set(key, !!page && await journalLocked(recipient, page));
    }
    return known.get(key)!;
  };
}
