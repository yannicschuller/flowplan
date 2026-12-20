// Calendar subscriptions: a calendar view as an iCalendar feed for Apple,
// Google or Outlook calendars. Each person gets their own secret link per
// view (only its hash is stored); every request checks that the account is
// active and may still read the database, and shows only records visible
// to that person. Repeating entries become RRULE/EXDATE, so calendar apps
// show the series themselves.
import { createHash, randomBytes } from "node:crypto";
import { id, one, run } from "./db";
import { HttpError } from "./auth";
import { moduleOff } from "./instance-modules";
import { pageRole, requirePage } from "./permissions";
import { journalLocked } from "./journal-extras";
import { queryDatabaseRows } from "./database-query";
import { calendarRange, calendarSchema } from "./database-calendar";
import { scheduleFields } from "./database-timeline";
import { cellText } from "./cell-text";
import { eventDecor } from "./calendar-event-context";
import { icsRecurrenceLines, parseRecurrence } from "./recurrence";
import type { Field, Identity, Page, Row, View } from "./types";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");

async function calendarView(pageId: string, viewId: string) {
  const db = await one<{ fields: string; views: string }>(
    "SELECT fields,views FROM databases WHERE page_id=?",
    pageId,
  );
  if (!db) throw new HttpError(404, "Datenbank nicht gefunden.");
  const fields = JSON.parse(db.fields) as Field[];
  const view = (JSON.parse(db.views) as View[]).find((v) => v.id === viewId);
  if (!view || view.type !== "calendar")
    throw new HttpError(404, "Kalenderansicht nicht gefunden.");
  return { fields, view };
}

// A new secret link for this person and view; an older one stops working.
export async function createCalendarFeed(user: Identity, pageId: string, viewId: string) {
  // A credential of its own would outlive the API token (as for CardDAV).
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  const page = await requirePage(user, pageId);
  await calendarView(page.id, viewId);
  const token = randomBytes(24).toString("base64url");
  await run("DELETE FROM calendar_feeds WHERE user_id=? AND page_id=? AND view_id=?", user.id, page.id, viewId);
  await run(
    "INSERT INTO calendar_feeds(id,user_id,page_id,view_id,token_hash,created_at) VALUES(?,?,?,?,?,?)",
    id(),
    user.id,
    page.id,
    viewId,
    hashToken(token),
    Date.now(),
  );
  return { url: `${appUrl()}/api/calendar/${token}.ics` };
}
export async function revokeCalendarFeed(user: Identity, pageId: string, viewId: string) {
  await run("DELETE FROM calendar_feeds WHERE user_id=? AND page_id=? AND view_id=?", user.id, pageId, viewId);
}
export async function hasCalendarFeed(user: Identity, pageId: string, viewId: string) {
  return !!(await one("SELECT 1 FROM calendar_feeds WHERE user_id=? AND page_id=? AND view_id=?", user.id, pageId, viewId));
}

// RFC 5545 text: escape, then fold lines at 75 octets.
const text = (s: string) =>
  s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
function fold(line: string) {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  for (const char of line) {
    if (Buffer.byteLength(current + char, "utf8") > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = "";
    }
    current += char;
  }
  parts.push(current);
  return parts.join("\r\n ");
}
const utc = (iso: string) =>
  new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const day = (date: string) => date.slice(0, 10).replace(/-/g, "");
function nextDay(date: string) {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function calendarFeed(token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) throw new HttpError(404, "Unbekannter Kalender.");
  // Calendar sync switched off for the instance (#836): no feed is served.
  if (await moduleOff("calendar")) throw new HttpError(404, "Unbekannter Kalender.");
  const feed = await one<{ user_id: string; page_id: string; view_id: string }>(
    "SELECT user_id,page_id,view_id FROM calendar_feeds WHERE token_hash=?",
    hashToken(token),
  );
  if (!feed) throw new HttpError(404, "Unbekannter Kalender.");
  const account = await one<Identity>(
    "SELECT * FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL",
    feed.user_id,
  );
  if (!account) throw new HttpError(404, "Unbekannter Kalender.");
  const user = { ...account, groups: [], isAdmin: false } as Identity;
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", feed.page_id);
  // Behind a journal PIN the feed stays closed like any other way in.
  if (!page || !(await pageRole(user, page)) || await journalLocked(user, page)) throw new HttpError(404, "Unbekannter Kalender.");
  const { fields, view } = await calendarView(page.id, feed.view_id);
  const zone = calendarSchema.safeParse(view.calendar).success
    ? (view.calendar as { timeZone: string }).timeZone
    : "UTC";
  // The view's filter on the server (lib/database-query.ts); no related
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
    `X-WR-CALNAME:${text(`${page.title || "Kalender"} – ${view.name}`)}`,
    `X-WR-TIMEZONE:${zone}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT30M",
    "X-PUBLISHED-TTL:PT30M",
  ];
  for (const row of shown) {
    const range = calendarRange(row, fields, view, zone);
    if (!range) continue;
    const title = cellText(row.cells[titleField?.id || ""]) || "Ohne Titel";
    const link = `${appUrl()}/#page=${page.id}&row=${row.id}`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${row.id}@${host}`,
      `DTSTAMP:${stamp}`,
      `SUMMARY:${text(decor ? decor.title(row, title) : title)}`,
      `URL:${link}`,
      `DESCRIPTION:${text(decor ? decor.description(row, link) : link)}`,
    );
    if (range.timed)
      lines.push(`DTSTART:${utc(range.start)}`, `DTEND:${utc(range.end)}`);
    else
      lines.push(`DTSTART;VALUE=DATE:${day(range.start)}`, `DTEND;VALUE=DATE:${day(nextDay(range.end))}`);
    const rule = parseRecurrence((row as Row & { recurrence?: string }).recurrence);
    if (rule) lines.push(...icsRecurrenceLines(rule, range.start, range.timed, zone));
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
