// Calendar subscriptions: a calendar view as an iCalendar feed for Apple,
// Google or Outlook calendars. Each person gets their own secret link per
// view (only its hash is stored); every request checks that the account is
// active and may still read the database, and shows only records visible
// to that person. Repeating entries become RRULE/EXDATE, so calendar apps
// show the series themselves.
import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { id, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { calendarFeedsTable } from "@/modules/platform/db-schema/calendar-feeds";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { HttpError } from "@/modules/platform/http-error";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/page-locks/page-locks";
import { queryDatabaseRows } from "@/modules/databases/database-query";
import { calendarRange, calendarSchema } from "@/modules/database-model/database-calendar";
import { scheduleFields } from "@/modules/database-model/database-timeline";
import { rowEventLines } from "./ical-row";
import { fold, icsText, utc } from "./ical-format";
import { eventDecor } from "./calendar-event-context";
import type { Field, Identity, Page, View } from "@/modules/shared/types";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

async function calendarView(pageId: string, viewId: string) {
  const [db] = await orm.select({ fields: databasesTable.fields, views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  if (!db) throw new HttpError(404, "Datenbank nicht gefunden.");
  const fields: Field[] = JSON.parse(db.fields);
  const views: View[] = JSON.parse(db.views);
  const view = views.find((v) => v.id === viewId);
  if (!view || view.type !== "calendar")
    throw new HttpError(404, "Kalenderansicht nicht gefunden.");
  return { fields, view };
}

const feedOf = (userId: string, pageId: string, viewId: string) =>
  and(eq(calendarFeedsTable.user_id, userId), eq(calendarFeedsTable.page_id, pageId), eq(calendarFeedsTable.view_id, viewId));

// A new secret link for this person and view; an older one stops working.
export async function createCalendarFeed(user: Identity, pageId: string, viewId: string) {
  // A credential of its own would outlive the API token (as for CardDAV).
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  const page = await requirePage(user, pageId);
  await calendarView(page.id, viewId);
  const token = randomBytes(24).toString("base64url");
  await orm.delete(calendarFeedsTable).where(feedOf(user.id, page.id, viewId));
  await orm.insert(calendarFeedsTable).values({ id: id(), user_id: user.id, page_id: page.id, view_id: viewId, token_hash: hashToken(token), created_at: Date.now() });
  return { url: `${appUrl()}/api/calendar/${token}.ics` };
}
export async function revokeCalendarFeed(user: Identity, pageId: string, viewId: string) {
  await orm.delete(calendarFeedsTable).where(feedOf(user.id, pageId, viewId));
}
export async function hasCalendarFeed(user: Identity, pageId: string, viewId: string) {
  return !!(await orm.select({ one: sql`1` }).from(calendarFeedsTable).where(feedOf(user.id, pageId, viewId)).limit(1)).length;
}

export async function calendarFeed(token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) throw new HttpError(404, "Unbekannter Kalender.");
  // Calendar sync switched off for the instance (#836): no feed is served.
  if (await moduleOff("calendar")) throw new HttpError(404, "Unbekannter Kalender.");
  const [feed] = await orm
    .select({ user_id: calendarFeedsTable.user_id, page_id: calendarFeedsTable.page_id, view_id: calendarFeedsTable.view_id })
    .from(calendarFeedsTable)
    .where(eq(calendarFeedsTable.token_hash, hashToken(token)))
    .limit(1);
  if (!feed) throw new HttpError(404, "Unbekannter Kalender.");
  // Raw: SELECT * read as an Identity and a Page.
  const account = await one<Identity>(
    "SELECT * FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL",
    feed.user_id,
  );
  if (!account) throw new HttpError(404, "Unbekannter Kalender.");
  const user: Identity = { ...account, groups: [], isAdmin: false };
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", feed.page_id);
  // Behind a journal PIN the feed stays closed like any other way in.
  if (!page || !(await pageRole(user, page)) || await journalLocked(user, page)) throw new HttpError(404, "Unbekannter Kalender.");
  const { fields, view } = await calendarView(page.id, feed.view_id);
  const zone = calendarSchema.safeParse(view.calendar).data?.timeZone ?? "UTC";
  // The view's filter on the server (modules/databases/database-query.ts); no related
  // records, as before.
  // A view placed by a formula (#1385) needs the records' computed cells.
  const shown = (await queryDatabaseRows(user, page, fields, view, { related: { related: {}, relatedSchemas: {} }, computed: scheduleFields(fields, view).computed })).rows;
  const titleField = fields[0];
  // The view's properties in title and description (#844); null: as before.
  const decor = await eventDecor(user, page, fields, view, zone);
  const host = new URL(appUrl()).host;
  const stamp = utc(new Date().toISOString());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Flowplan//Kalender//DE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsText(`${page.title || "Kalender"} – ${view.name}`)}`,
    `X-WR-TIMEZONE:${zone}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT30M",
    "X-PUBLISHED-TTL:PT30M",
  ];
  for (const row of shown) {
    const range = calendarRange(row, fields, view, zone);
    if (!range) continue;
    lines.push(...rowEventLines(row, range, {
      titleFieldId: titleField?.id || "",
      decor, zone, uid: `${row.id}@${host}`, stamp,
      link: `${appUrl()}/#page=${page.id}&row=${row.id}`,
    }));
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
