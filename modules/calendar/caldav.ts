// Two-way calendar sync over CalDAV: a calendar view becomes a calendar in
// Apple Calendar, Thunderbird or DAVx⁵ (Android) – changes there (new
// events, moved times, renamed or deleted events) write back to the
// database. Each person creates an access per view; the password is shown
// once and only its hash is stored. Records follow the person's rights:
// they only see what they may read and only change what they may edit.
//
// Served from proxy.ts, because route handlers do not accept the WebDAV
// methods PROPFIND and REPORT.
import { addDays, fold, unText, utc } from "./ical-format";
import { serverError } from "@/modules/platform/request-context";
import { assertFieldsWritable } from "@/modules/record-access/field-access";
import { Temporal } from "@js-temporal/polyfill";
import { eq, sql } from "drizzle-orm";
import { all, id, one, transaction, nowText } from "@/modules/platform/db";
import { sql as dialect } from "@/modules/platform/db-driver/dialect";
import { orm } from "@/modules/platform/orm";
import { caldavAccessesTable } from "@/modules/platform/db-schema/caldav-accesses";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { rowTrashTable } from "@/modules/platform/db-schema/row-trash";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { readOnlyRefusal } from "@/modules/instance/instance-read-only";
import { HttpError } from "@/modules/platform/http-error";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/page-locks/page-locks";
import { visibleRows, assertRowAccess } from "@/modules/record-access/row-access";
import { queryRows } from "@/modules/database-model/database";
import { calendarRange, calendarSchema } from "@/modules/database-model/database-calendar";
import { scheduleFields } from "@/modules/database-model/database-timeline";
import { rowEventLines } from "./ical-row";
import { eventDecor, type EventDecor } from "./calendar-event-context";
import { localDay, recurrenceSchema, type Recurrence } from "@/modules/shared/recurrence";
import { rowChanged, rowCreated } from "@/modules/workflows/automations";
import { trashRow } from "@/modules/databases/row-trash";
// A deleted record's trashed workflow sub-pages are paused through the platform slot (modules/platform/workflow-page-hooks.ts).
import "@/modules/workflows/run-control";
import { maintainRowOrders } from "@/modules/databases/row-order-server";
import { cellsFromFilters } from "@/modules/database-model/filter-cells";
import { resolveMe } from "@/modules/database-model/me-filter";
import { validFilterCells } from "@/modules/databases/database-operations";
import type { Field, Identity, Page, Row, View } from "@/modules/shared/types";
import { appUrl, BASE, hash, viewOf } from "./caldav-access";

export { createCalDavAccess, hasCalDavAccess, revokeCalDavAccess } from "./caldav-access";

/* ---------- Context of a request ---------- */

// `decor`: the view's properties in title and description (#844); null: none.
type Context = { access: string; user: Identity; page: Page; view: View; fields: Field[]; zone: string; canWrite: boolean; decor: EventDecor | null };

async function authenticate(request: Request): Promise<Context | null> {
  const header = request.headers.get("authorization") || "";
  const basic = /^Basic\s+(.+)$/i.exec(header);
  if (!basic) return null;
  const decoded = Buffer.from(basic[1], "base64").toString("utf8");
  const password = decoded.slice(decoded.indexOf(":") + 1);
  if (!password || password.length > 200) return null;
  const [access] = await orm
    .select({ id: caldavAccessesTable.id, user_id: caldavAccessesTable.user_id, page_id: caldavAccessesTable.page_id, view_id: caldavAccessesTable.view_id })
    .from(caldavAccessesTable)
    .where(eq(caldavAccessesTable.token_hash, hash(password)))
    .limit(1);
  if (!access) return null;
  // Raw: SELECT * read as an Identity, a Page and a Row (here and below).
  const account = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL", access.user_id);
  if (!account) return null;
  const user: Identity = { ...account, groups: [], isAdmin: false };
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", access.page_id);
  const role = page ? (await pageRole(user, page)) : null;
  const view = page ? (await viewOf(page.id, access.view_id)) : undefined;
  // Behind a journal PIN the calendar stays closed like any other way in.
  if (!page || !role || !view || await journalLocked(user, page)) return null;
  const fields: Field[] = JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1))[0]!.fields);
  const zone = calendarSchema.safeParse(view.calendar).data?.timeZone ?? "UTC";
  return { access: access.id, user, page, view, fields, zone, canWrite: (role === "owner" || role === "editor") && !page.locked, decor: await eventDecor(user, page, fields, view, zone) };
}

// The view's events, or those of them with an id in `only`: a request that
// names its events does not read the whole database.
async function events(ctx: Context, only?: string[]) {
  // (No id holds a NUL, and PostgreSQL refuses one in JSON.)
  const wanted = only && JSON.stringify([...new Set(only)].filter((rid) => !rid.includes("\0")));
  const stored = wanted
    ? await all<Row & { cells: string }>(`SELECT * FROM rows WHERE page_id=? AND id IN ${dialect.jsonValues()}`, ctx.page.id, wanted)
    : await all<Row & { cells: string }>("SELECT * FROM rows WHERE page_id=?", ctx.page.id);
  const rows = stored.map((r): Row => ({ ...r, cells: JSON.parse(r.cells) }));
  return queryRows(await visibleRows(ctx.user, ctx.page, rows), ctx.fields, ctx.view, "", {}, {}, new Date(), { me: ctx.user.id }).filter((r) => calendarRange(r, ctx.fields, ctx.view, ctx.zone));
}
// With the view's event text the generated part counts too: a changed
// status, a renamed related record or a changed setting is a new version.
const plainEtag = (r: Pick<typeof rowsTable.$inferSelect, "id" | "version">) => `"${String(r.version)}-${r.id.slice(0, 8)}"`;
const etag = (ctx: Context, r: Row) => (ctx.decor ? `"${r.version}-${r.id.slice(0, 8)}-${ctx.decor.fingerprint(r)}"` : plainEtag(r));
const ctag = (ctx: Context, rows: Row[]) => hash(rows.map((r) => etag(ctx, r)).join(",")).slice(0, 24);

/* ---------- iCalendar ---------- */

function eventIcs(ctx: Context, row: Row) {
  const range = calendarRange(row, ctx.fields, ctx.view, ctx.zone)!;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Flowplan//CalDAV//DE",
    ...rowEventLines(row, range, {
      titleFieldId: ctx.fields[0]?.id || "",
      decor: ctx.decor, zone: ctx.zone, uid: row.id, stamp: utc(new Date().toISOString()),
      link: `${appUrl()}/#page=${ctx.page.id}&row=${row.id}`,
    }),
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

// The first VEVENT of an iCalendar body: title, start and end as values
// for date properties ("2026-10-06" or "2026-10-06T08:00Z").
export function parseEvent(body: string) {
  const unfolded = body.replace(/\r?\n[ \t]/g, "");
  const block = /BEGIN:VEVENT([\s\S]*?)END:VEVENT/.exec(unfolded)?.[1];
  if (!block) throw new HttpError(400, "Kein Termin im Kalenderdaten-Text.");
  const prop = (name: string) => {
    const m = new RegExp(`^${name}((?:;[^:\\r\\n]*)?):(.*)$`, "mi").exec(block);
    return m ? { params: m[1], value: m[2].trim() } : null;
  };
  const when = (p: { params: string; value: string } | null) => {
    if (!p) return null;
    const date = /^(\d{4})(\d{2})(\d{2})$/.exec(p.value);
    if (date || /VALUE=DATE(?!-)/i.test(p.params)) {
      const d = /^(\d{4})(\d{2})(\d{2})/.exec(p.value)!;
      return { allDay: true, value: `${d[1]}-${d[2]}-${d[3]}` };
    }
    const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(p.value);
    if (!t) throw new HttpError(400, "Unbekanntes Datumsformat.");
    const local = `${t[1]}-${t[2]}-${t[3]}T${t[4]}:${t[5]}:${t[6]}`;
    if (t[7]) return { allDay: false, value: `${local.slice(0, 16)}Z` };
    const zone = /TZID=([^;:]+)/i.exec(p.params)?.[1]?.replace(/^"|"$/g, "");
    try {
      const instant = zone ? Temporal.PlainDateTime.from(local).toZonedDateTime(zone).toInstant() : Temporal.Instant.from(`${local}Z`);
      return { allDay: false, value: `${instant.toString().slice(0, 16)}Z` };
    } catch {
      return { allDay: false, value: `${local.slice(0, 16)}Z` };
    }
  };
  const start = when(prop("DTSTART"));
  if (!start) throw new HttpError(400, "Termin ohne Beginn.");
  let end = when(prop("DTEND"));
  // All-day ends are exclusive in iCalendar; the database keeps the last day.
  if (end?.allDay) end = { ...end, value: addDays(end.value, -1) };
  const exdates = [...block.matchAll(/^EXDATE((?:;[^:\r\n]*)?):(.*)$/gim)].flatMap((m) =>
    m[2].split(",").map((value) => when({ params: m[1], value: value.trim() })!),
  );
  return {
    uid: prop("UID")?.value || "",
    title: unText(prop("SUMMARY")?.value || "").slice(0, 500),
    start,
    end: end && end.value !== start.value ? end : null,
    rrule: prop("RRULE")?.value || "",
    exdates,
  };
}

// The repeat rule of a PUT event as the app keeps it: FREQ, INTERVAL, COUNT,
// UNTIL and EXDATE, plus what only restates the start (BYDAY of a weekly
// rule on its weekday, the month-end rules eventIcs sends). Anything else
// the app cannot repeat is refused rather than dropped. Skipped dates and
// the end are local days in `zone`, as in the calendar.
export function eventRecurrence(event: ReturnType<typeof parseEvent>, zone: string): Recurrence | null {
  if (!event.rrule) return null;
  const refuse = (): never => {
    throw new HttpError(403, "Diese Wiederholung kann K-Note nicht abbilden (nur täglich, wöchentlich, monatlich oder jährlich mit Intervall, Anzahl oder Enddatum).");
  };
  const parts = new Map<string, string>();
  for (const part of event.rrule.split(";")) {
    const [key, value = ""] = part.split("=");
    if (!key || parts.has(key.toUpperCase())) refuse();
    parts.set(key.toUpperCase(), value.toUpperCase());
  }
  const freq = parts.get("FREQ")?.toLowerCase();
  if (freq !== "daily" && freq !== "weekly" && freq !== "monthly" && freq !== "yearly") return refuse();
  const day = (v: { allDay: boolean; value: string }) => (v.allDay ? v.value : localDay(v.value, zone));
  const first = Temporal.PlainDate.from(day(event.start));
  const weekdays = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
  let anchor: number | undefined;
  for (const [key, value] of parts) {
    if (["FREQ", "INTERVAL", "COUNT", "UNTIL", "WKST"].includes(key)) continue;
    const sameDay = key === "BYDAY" && freq === "weekly" && value === weekdays[first.dayOfWeek - 1];
    const sameMonth = key === "BYMONTH" && freq === "yearly" && Number(value) === first.month;
    const sameMonthDay = key === "BYMONTHDAY" && value === String(first.day) && first.day <= 28;
    // BYMONTHDAY=28,…,n;BYSETPOS=-1: the n-th, or the last day of shorter months.
    const monthEnd =
      key === "BYMONTHDAY" &&
      parts.get("BYSETPOS") === "-1" &&
      /^28(,29(,30(,31)?)?)?$/.test(value) &&
      (freq === "monthly" || (freq === "yearly" && parts.get("BYMONTH") === "2" && value === "28,29"));
    if (monthEnd) anchor = Number(value.split(",").at(-1));
    else if (!(sameDay || sameMonth || sameMonthDay || (key === "BYSETPOS" && value === "-1" && parts.get("BYMONTHDAY")))) refuse();
  }
  if (anchor !== undefined && (first.day < 28 || first.day > anchor)) refuse();
  const until = parts.get("UNTIL");
  let untilDay: string | undefined;
  if (until) {
    const d = /^(\d{4})(\d{2})(\d{2})(T\d{6}Z?)?$/.exec(until);
    if (!d) return refuse();
    const value = d[4]
      ? `${d[1]}-${d[2]}-${d[3]}T${d[4].slice(1, 3)}:${d[4].slice(3, 5)}:${d[4].slice(5, 7)}${d[4].endsWith("Z") ? "Z" : ""}`
      : `${d[1]}-${d[2]}-${d[3]}`;
    untilDay = d[4]?.endsWith("Z") ? localDay(value, zone) : value.slice(0, 10);
  }
  const count = parts.has("COUNT") ? Number(parts.get("COUNT")) : undefined;
  // A single occurrence is no repetition.
  if (count === 1) return null;
  const exclude = [...new Set(event.exdates.map(day))].filter((d) => d > first.toString()).sort();
  const parsed = recurrenceSchema.safeParse({
    freq,
    interval: parts.has("INTERVAL") ? Number(parts.get("INTERVAL")) : 1,
    ...(!!untilDay && { until: untilDay }),
    ...(count !== undefined && { count }),
    ...(!!exclude.length && { exclude }),
    ...(anchor !== undefined && anchor !== first.day && { day: anchor }),
  });
  return parsed.success ? parsed.data : refuse();
}

/* ---------- WebDAV ---------- */

const xml = (body: string) =>
  new Response(`<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/">${body}</d:multistatus>`, {
    status: 207,
    headers: { "Content-Type": "application/xml; charset=utf-8", DAV: "1, 2, calendar-access" },
  });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const response = (href: string, props: string) =>
  `<d:response><d:href>${esc(href)}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;

function calendarProps(ctx: Context, rows: Row[]) {
  const privileges = ctx.canWrite
    ? "<d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege><d:privilege><d:write-content/></d:privilege><d:privilege><d:bind/></d:privilege><d:privilege><d:unbind/></d:privilege>"
    : "<d:privilege><d:read/></d:privilege>";
  const tag = ctag(ctx, rows);
  return (
    `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>` +
    `<d:displayname>${esc(`${ctx.page.title || "K-Note"} – ${ctx.view.name}`)}</d:displayname>` +
    `<c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>` +
    `<cs:getctag>${tag}</cs:getctag><d:sync-token>${tag}</d:sync-token>` +
    `<d:current-user-privilege-set>${privileges}</d:current-user-privilege-set>` +
    `<d:owner><d:href>${BASE}/principal/</d:href></d:owner>`
  );
}
const principalProps = () =>
  `<d:current-user-principal><d:href>${BASE}/principal/</d:href></d:current-user-principal>` +
  `<c:calendar-home-set><d:href>${BASE}/calendars/</d:href></c:calendar-home-set>` +
  `<d:principal-URL><d:href>${BASE}/principal/</d:href></d:principal-URL>` +
  `<d:resourcetype><d:collection/></d:resourcetype>`;

function hrefsOf(body: string) {
  return [...body.matchAll(/<(?:\w+:)?href>([^<]+)<\/(?:\w+:)?href>/g)].map((m) => decodeURIComponent(m[1].trim()));
}

export async function handleCalDav(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/.well-known/caldav")) return Response.redirect(`${url.origin}${BASE}/`, 301);
  if (request.method === "OPTIONS")
    return new Response(null, {
      headers: { Allow: "OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, REPORT", DAV: "1, 2, calendar-access" },
    });
  // Calendar sync switched off for the instance (#836): no CalDAV.
  if (await moduleOff("calendar")) return new Response("Nicht gefunden", { status: 404 });
  const ctx = await authenticate(request);
  if (!ctx)
    return new Response("Anmeldung erforderlich", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Flowplan CalDAV", charset="UTF-8"', DAV: "1, 2, calendar-access" },
    });
  // Calendar apps write with PUT and DELETE; not while the instance moves
  // (modules/instance/instance-read-only.ts). 403: the app keeps its change and reports it.
  const refusal = request.method === "PUT" || request.method === "DELETE" ? (await readOnlyRefusal(url.pathname)) : null;
  if (refusal) return new Response(refusal, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const parts = url.pathname.slice(BASE.length).split("/").filter(Boolean);
  const body = ["PROPFIND", "REPORT", "PUT"].includes(request.method) ? (await request.text()).slice(0, 2_000_000) : "";
  const depth = request.headers.get("depth") || "0";
  const home = `${BASE}/calendars/`;
  const collection = `${home}${ctx.access}/`;
  try {
    // Discovery: root and principal point to the calendar home.
    if (request.method === "PROPFIND" && (parts.length === 0 || parts[0] === "principal"))
      return xml(response(parts.length ? `${BASE}/principal/` : `${BASE}/`, principalProps()));
    if (request.method === "PROPFIND" && parts[0] === "calendars" && parts.length === 1) {
      let out = response(home, `<d:resourcetype><d:collection/></d:resourcetype><d:current-user-principal><d:href>${BASE}/principal/</d:href></d:current-user-principal>`);
      if (depth !== "0") out += response(collection, calendarProps(ctx, await events(ctx)));
      return xml(out);
    }
    if (parts[0] !== "calendars" || parts[1] !== ctx.access) return new Response("Nicht gefunden", { status: 404 });
    const rowId = parts[2]?.replace(/\.ics$/, "");
    if (!rowId) {
      if (request.method === "PROPFIND") {
        const rows = await events(ctx);
        let out = response(collection, calendarProps(ctx, rows));
        if (depth !== "0")
          for (const r of rows) out += response(`${collection}${r.id}.ics`, `<d:getetag>${esc(etag(ctx, r))}</d:getetag><d:getcontenttype>text/calendar; charset=utf-8; component=vevent</d:getcontenttype><d:resourcetype/>`);
        return xml(out);
      }
      if (request.method === "REPORT") {
        const wanted = /calendar-multiget/.test(body) ? hrefsOf(body).map((h) => h.split("/").pop()!.replace(/\.ics$/, "")) : undefined;
        const rows = await events(ctx, wanted);
        const withData = /calendar-data/.test(body) || !!wanted;
        return xml(
          rows.map((r) => response(`${collection}${r.id}.ics`, `<d:getetag>${esc(etag(ctx, r))}</d:getetag>${withData ? `<c:calendar-data>${esc(eventIcs(ctx, r))}</c:calendar-data>` : ""}`)).join(""),
        );
      }
      if (request.method === "GET" || request.method === "HEAD")
        return new Response(request.method === "HEAD" ? null : `K-Note: ${ctx.page.title} – ${ctx.view.name}`, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
      return new Response(null, { status: 405 });
    }
    // A single event.
    const [row] = await events(ctx, [rowId]);
    if (request.method === "GET" || request.method === "HEAD" || request.method === "PROPFIND") {
      if (!row) return new Response("Nicht gefunden", { status: 404 });
      if (request.method === "PROPFIND") return xml(response(`${collection}${row.id}.ics`, `<d:getetag>${esc(etag(ctx, row))}</d:getetag><d:getcontenttype>text/calendar; charset=utf-8; component=vevent</d:getcontenttype>`));
      return new Response(request.method === "HEAD" ? null : eventIcs(ctx, row), { headers: { "Content-Type": "text/calendar; charset=utf-8", ETag: etag(ctx, row) } });
    }
    if (!ctx.canWrite) return new Response("Nur lesen", { status: 403 });
    if (request.method === "DELETE") {
      if (!row) return new Response(null, { status: 404 });
      // Read-only records stay, as in the app.
      try {
        await assertRowAccess(ctx.user, ctx.page, row, true);
      } catch {
        return new Response("Nur lesen", { status: 403 });
      }
      await transaction(async () => {
        await trashRow(ctx.user, ctx.page, row.id);
        await maintainRowOrders(ctx.page.id);
      });
      return new Response(null, { status: 204 });
    }
    if (request.method === "PUT") {
      const ifMatch = request.headers.get("if-match");
      if (row && ifMatch && ifMatch !== "*" && ifMatch !== etag(ctx, row)) return new Response("Geändert", { status: 412 });
      if (!row && request.headers.get("if-none-match") !== "*" && (await orm.select({ one: sql`1` }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1)).length) return new Response("Geändert", { status: 412 });
      const event = parseEvent(body);
      const { start, end, computed } = scheduleFields(ctx.fields, ctx.view);
      if (!start) return new Response("Diese Ansicht hat kein Datum", { status: 409 });
      // Placed by a formula (#1385): its events are read-only.
      if (computed) return new Response("Nur lesen", { status: 403 });
      let recurrence: Recurrence | null;
      try {
        recurrence = eventRecurrence(event, ctx.zone);
      } catch (e) {
        return new Response(e instanceof Error ? e.message : undefined, { status: e instanceof HttpError ? e.status : 400 });
      }
      const rule = recurrence ? JSON.stringify(recurrence) : "";
      const patch = { [start.id]: event.start.value };
      if (end) patch[end.id] = event.end?.value ?? "";
      // Without the prefix or suffix the view adds to titles (#844).
      const title = row && ctx.decor ? ctx.decor.stripTitle(row, event.title) : event.title;
      if (title) patch[ctx.fields[0].id] = title;
      // Date properties this person may not change (modules/record-access/field-access.ts).
      try {
        await assertFieldsWritable(ctx.user, ctx.page, ctx.fields, Object.keys(patch));
      } catch {
        return new Response("Nur lesen", { status: 403 });
      }
      // A new event takes the values the view's filters ask for (#828), so
      // it stays in the calendar; the event's title and dates win.
      const fromFilters = row ? {} : await validFilterCells(ctx.user, ctx.page, ctx.fields, cellsFromFilters(ctx.fields, resolveMe(ctx.view, ctx.fields, ctx.user.id), Object.keys(patch)));
      const saved = await transaction(async () => {
        if (row) {
          const stored = (await one<Row & { cells: string }>("SELECT * FROM rows WHERE id=?", row.id))!;
          await assertRowAccess(ctx.user, ctx.page, stored, true);
          const before = JSON.parse(stored.cells);
          const after = { ...before, ...patch };
          await orm
            .update(rowsTable)
            .set({ cells: JSON.stringify(after), recurrence: rule, version: sql`${rowsTable.version} + 1`, updated_at: nowText(), updated_by: ctx.user.id })
            .where(eq(rowsTable.id, row.id));
          await rowChanged(ctx.user, ctx.page, row.id, before, after, ctx.fields);
          return row.id;
        }
        // A new event: a new record (the client's name becomes its id when it is one).
        const rid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rowId) && !(await orm.select({ one: sql`1` }).from(rowTrashTable).where(eq(rowTrashTable.id, rowId)).limit(1)).length ? rowId : id();
        await orm.insert(rowsTable).values({
          id: rid,
          page_id: ctx.page.id,
          cells: JSON.stringify({ [ctx.fields[0].id]: event.title || "Termin", ...fromFilters, ...patch }),
          position: Date.now(),
          created_by: ctx.user.id,
          updated_by: ctx.user.id,
          recurrence: rule,
        });
        await rowCreated(ctx.user, ctx.page, rid);
        return rid;
      });
      const [stored] = await orm.select({ id: rowsTable.id, version: rowsTable.version }).from(rowsTable).where(eq(rowsTable.id, saved)).limit(1);
      // With event text the version as the calendar will list it.
      const [shown] = ctx.decor ? await events(ctx, [saved]) : [];
      const headers = new Headers({ ETag: shown ? etag(ctx, shown) : plainEtag(stored) });
      if (saved !== rowId) headers.set("Location", `${collection}${saved}.ics`);
      return new Response(null, { status: row ? 204 : 201, headers });
    }
    return new Response(null, { status: 405, headers: { Allow: "OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, REPORT" } });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : serverError(e);
    if (status === 500) console.error("CalDAV", e);
    return new Response(e instanceof HttpError ? e.message : "Fehler", { status });
  }
}
