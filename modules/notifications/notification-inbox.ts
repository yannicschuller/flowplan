// The inbox's notifications: the newest ones with the bootstrap, older
// ones page by page (GET /api/notifications/inbox?before=<id>), the number
// of unread ones for the badges, and the command for several at once.
import { z } from "zod";
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { all, nowText } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { HttpError } from "@/modules/platform/http-error";
import { LOCKED_NOTICE, lockedNotification } from "./locked-notification";
import { mapAsync } from "@/modules/shared/each-async";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Bootstrap, Identity } from "@/modules/shared/types";

type InboxRow = Bootstrap["notifications"][number];
// The bootstrap's first page; GET …/inbox pages after it.
export const INBOX_FIRST = 100;
export const INBOX_PAGE = 50;
const n = notificationsTable;
const INBOX_COLUMNS =
  "id,body,markup,page_id,row_id,thread_id,link,kind,read_at,created_at,actor_id,subtype,severity,params,excerpt";

// Newest first; `before`: the id of the last one the client has.
export async function inboxNotifications(user: Identity, { before, limit = INBOX_FIRST }: { before?: string | null; limit?: number } = {}) {
  let where = "";
  const args: (string | number)[] = [user.id];
  if (before) {
    const [cursor] = await orm
      .select({ created_at: n.created_at, seq: n.seq })
      .from(n)
      .where(and(eq(n.id, before), eq(n.user_id, user.id)))
      .limit(1);
    // Removed meanwhile: start again from the newest.
    if (cursor) {
      where = " AND (created_at<? OR (created_at=? AND seq<?))";
      args.push(cursor.created_at!, cursor.created_at!, cursor.seq!);
    }
  }
  // Raw: the LIMIT comes from the caller and stays a bound value (Drizzle drops a negative limit).
  const rows = await all<InboxRow & { kind: string | null }>(
    `SELECT ${INBOX_COLUMNS} FROM notifications WHERE user_id=? AND push_only IS NULL${where} ORDER BY created_at DESC,seq DESC LIMIT ?`,
    ...args,
    limit + 1,
  );
  const locked = await lockedNotification();
  const notifications = await mapAsync(rows.slice(0, limit), async (n) =>
    // Behind a journal PIN not entered: only that the journal is locked –
    // no text, values or excerpt.
    (await locked(n, user.id))
      ? { ...n, body: LOCKED_NOTICE, markup: null, subtype: null, severity: null, params: null, excerpt: null }
      : n,
  );
  return { notifications, more: rows.length > limit };
}

export async function unreadNotifications(userId: string) {
  const [row] = await orm
    .select({ n: count() })
    .from(n)
    .where(and(eq(n.user_id, userId), isNull(n.read_at), isNull(n.push_only)));
  return Number(row?.n || 0);
}

// notification.bulk: read, unread or remove several of your own at once.
export const notificationBulkSchema = z.object({
  notificationIds: z.array(z.string().min(1).max(100)).min(1).max(500),
  op: z.enum(["read", "unread", "delete"]),
});
export async function notificationBulk(user: Identity, input: Parameters<CommandRunner>[1]) {
  const { notificationIds, op } = notificationBulkSchema.parse(input);
  const ids = [...new Set(notificationIds)];
  const mine = and(eq(n.user_id, user.id), inArray(n.id, ids));
  const changed =
    op === "delete"
      ? await changes(orm.delete(n).where(mine))
      : await changes(
          // Read stays read since then; unread clears it.
          orm
            .update(n)
            .set({ read_at: op === "read" ? sql`coalesce(${n.read_at}, ${nowText()})` : null })
            .where(mine),
        );
  if (!Number(changed)) throw new HttpError(404, "Benachrichtigung nicht gefunden.");
  return { changed: Number(changed) };
}
