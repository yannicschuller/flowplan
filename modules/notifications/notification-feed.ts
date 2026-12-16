// The newest inbox notifications in short, for apps that ask by themselves
// instead of receiving push: the desktop app (flowplan-desktop) has no push
// service in Electron and polls GET /api/notifications with the session of
// its profile. It gets what the inbox shows – the line in the reader's
// language, where it leads – plus whether the person wants push for that kind
// (Settings → Notifications), so the app shows a system notification only
// where push would have arrived too. With `pushOnly` (desktop newer than
// 1.4.4, #955) also the chat's notifications that go to push only (direct
// messages, mentions, channels set to all messages) – never a call's ring,
// which the window shows itself – and whether the person is silenced now
// (do not disturb, quiet hours: `quiet`). Each item names its `subtype`
// (modules/platform/notification-kinds.ts: "assignment", "task_due", "chat_mention" …)
// and the `actions` the desktop app may offer as buttons (0.14.3,
// POST /api/notifications/action).
import { and, count, desc, eq, gte, isNull, or, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { cellText } from "@/modules/shared/cell-text";
import { contentLocale } from "@/modules/platform/content-locale";
import { notificationBody } from "./notification-body";
import { userClockHours } from "@/modules/notifications/user-clock";
import { notificationOn } from "@/modules/platform/notification-kinds";
import { notificationUrl } from "@/modules/ui/page-location";
import { pageRole } from "@/modules/workspaces/permissions";
import { notificationHooks } from "./notification-hooks";
import { LOCKED_NOTICE, lockedNotification } from "./locked-notification";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";
import { categoryActions, notificationCategory } from "./notification-targets";

const LIMIT = 50;
// Without `since`: the latest few, enough for an app to know what is old.
const FIRST = 20;

// "2026-10-22 08:15:00" (SQLite, UTC) ↔ ISO 8601.
const toIso = (value: string | null) => {
  if (value === null) throw new TypeError("Missing notification timestamp");
  return `${value.replace(" ", "T")}Z`;
};
const toSql = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

// `since`: server time (ISO 8601 or milliseconds, modules/offline/offline-changes.ts
// parseSince); notifications from that second on, the app drops the ones it
// already knows by their id.
export async function notificationFeed(user: Identity, since: number | null, options: { pushOnly?: boolean; acceptLanguage?: string | null } = {}) {
  const n = notificationsTable;
  const rows = await orm
    .select({
      id: n.id,
      kind: n.kind,
      subtype: n.subtype,
      params: n.params,
      body: n.body,
      page_id: n.page_id,
      row_id: n.row_id,
      thread_id: n.thread_id,
      link: n.link,
      read_at: n.read_at,
      created_at: n.created_at,
      // The platform's preference test, written for qualified columns.
      push: sql<number>`${sql.raw(notificationOn("push", '"notifications"."user_id"', '"notifications"."kind"'))}`,
    })
    .from(n)
    .where(
      and(
        eq(n.user_id, user.id),
        options.pushOnly ? or(isNull(n.push_only), and(eq(n.kind, "chat"), sql`coalesce(${n.subtype}, '') <> 'call_ring'`)) : isNull(n.push_only),
        since === null ? undefined : gte(n.created_at, toSql(since)),
      ),
    )
    .orderBy(desc(n.created_at), desc(n.seq))
    .limit(since === null ? FIRST : LIMIT);
  const [counted] = await orm
    .select({ n: count() })
    .from(n)
    .where(and(eq(n.user_id, user.id), isNull(n.read_at), isNull(n.push_only)));
  const unread = Number(counted?.n || 0);
  const locale = contentLocale();
  // A date reminder's date in the request's language and the person's clock (#1157).
  const hours = await userClockHours(user.id, locale, options.acceptLanguage);
  const pages = new Map<string, Page | null>();
  const pageOf = async (pid: string) => {
    if (!pages.has(pid)) {
      // The whole page row goes to pageRole and hiddenRowIds: raw, so no column is left out.
      const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pid);
      pages.set(pid, page && await pageRole(user, page) ? page : null);
    }
    return pages.get(pid)!;
  };
  const locked = await lockedNotification();
  const chat = options.pushOnly ? notificationHooks().chat : null;
  return {
    now: new Date().toISOString(),
    unread,
    ...(!!options.pushOnly && { quiet: await (await import("./do-not-disturb")).silencedNow(user.id, Date.now()) }),
    notifications: await mapAsync(rows, async (n) => {
      const page = n.page_id ? (await pageOf(n.page_id)) : null;
      // Behind a journal PIN not entered: neither its text nor the record.
      const secret = !!page && await locked(n, user.id);
      // Like push (modules/notifications/push.ts): nothing for a page that is gone or no
      // longer readable, and nothing about a record hidden from the reader.
      const hidden = !!n.row_id && !!page && (await notificationHooks().recordAccess.hiddenRowIds(user, page)).has(n.row_id);
      // A chat message deleted meanwhile, or a conversation no longer readable.
      const chatGone = !!chat && !n.page_id && !!n.link?.startsWith("#chat/") && !(await chat.linkReadable(user.id, n.link));
      const gone = (!!n.page_id && !page) || hidden || chatGone;
      let detail = "";
      if (page && n.row_id && !hidden && !secret) {
        const d = databasesTable,
          r = rowsTable;
        const fields: Field[] = JSON.parse((await orm.select({ fields: d.fields }).from(d).where(eq(d.page_id, page.id)).limit(1))[0]?.fields || "[]");
        const [cells] = await orm.select({ cells: r.cells }).from(r).where(and(eq(r.id, n.row_id), eq(r.page_id, page.id))).limit(1);
        if (cells) {
          const values: Row["cells"] = JSON.parse(cells.cells);
          detail = cellText(values[fields[0]?.id || "title"]).trim();
        }
      }
      // Buttons only on what can be read: nothing but "read" on a page or
      // record gone or hidden, or behind a journal PIN.
      const actions = gone || secret ? (["read"] as const) : categoryActions(await notificationCategory(n, true));
      return {
        id: n.id,
        kind: n.kind,
        subtype: n.subtype || null,
        text: (secret ? notificationBody({ body: LOCKED_NOTICE }, locale, hours) : notificationBody(n, locale, hours)).slice(0, 300),
        detail: detail.slice(0, 120),
        url: gone ? "/#inbox" : notificationUrl(n),
        createdAt: toIso(n.created_at),
        read: !!n.read_at,
        push: !!n.push && !gone,
        actions: [...actions],
      };
    }),
  };
}
