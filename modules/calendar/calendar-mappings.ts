// The connections and mappings of the calendar sync (modules/calendar/
// calendar-sync.ts): which of a person's external calendars is mapped to
// which view of which database, and ending a connection or a mapping (the
// commands in modules/api/api.ts). The sync engine itself – providers,
// adapters, pulling and pushing – stays in calendar-sync.ts, which
// re-exports these.
import { z } from "zod";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { audit, id } from "@/modules/platform/db";
import { changes as changed, orm } from "@/modules/platform/orm";
import { calendarSyncMappingsTable } from "@/modules/platform/db-schema/calendar-sync-mappings";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { calendarConnectionsTable } from "@/modules/platform/db-schema/calendar-connections";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { scheduleFields } from "@/modules/database-model/database-timeline";
import { openSecret } from "@/modules/platform/secret-box";
import { canonicalUrl } from "./caldav-client";
import { createCalendarDatabase, newCalendarDatabase } from "./calendar-database";
import type { CalendarSyncProvider, oauthProviders } from "./calendar-sync-view";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Field, Identity, View } from "@/modules/shared/types";

type OAuthProvider = (typeof oauthProviders)[number];
export type ConnectionRow = {
  id: string;
  user_id: string;
  provider: CalendarSyncProvider;
  account: string;
  refresh_token: string;
  access_token: string | null;
  access_expires: number;
  last_error: string | null;
  created_at: number;
  scope?: string | null;
  // Not stored: somebody waits – no retries, each request at most this many ms.
  quick?: number;
};

// What a connection is for, and the least the provider must allow for it:
// syncing a database view, asking when a calendar is busy (booking pages,
// #1666) and entering bookings into one. A connection starts with what it is
// for and asks for more when it is used for more.
//   Google     busy: the list of calendars and their free/busy times, no
//              event is readable. enter: events, on the person's own
//              calendars only.
//   Microsoft  busy: Calendars.ReadBasic (no body, no attachments); it has
//              nothing less for more than the main calendar. enter:
//              Calendars.ReadWrite is the only permission that writes.
export type CalendarUse = "sync" | "busy" | "enter";
const G = "https://www.googleapis.com/auth/";
const M = "https://graph.microsoft.com/";
export const GRANTS = {
  google: {
    sync: [`${G}calendar`],
    busy: [`${G}calendar.calendarlist.readonly`, `${G}calendar.events.freebusy`],
    enter: [`${G}calendar.calendarlist.readonly`, `${G}calendar.events.freebusy`, `${G}calendar.events.owned`],
  },
  microsoft: { sync: [`${M}Calendars.ReadWrite`], busy: [`${M}Calendars.ReadBasic`], enter: [`${M}Calendars.ReadWrite`] },
} satisfies Record<OAuthProvider, Record<CalendarUse, string[]>>;
// calendar_connections.scope: NULL for connections from before #1666, which
// were all made for syncing.
export const scopesOf = (conn: Pick<ConnectionRow, "provider" | "scope">) =>
  conn.provider === "caldav" ? [] : conn.scope == null ? GRANTS[conn.provider].sync : conn.scope.split(" ").filter(Boolean);
export function allows(conn: Pick<ConnectionRow, "provider" | "scope">, use: CalendarUse) {
  if (conn.provider === "caldav") return true;
  const have = scopesOf(conn);
  // The right to sync includes the others.
  return [GRANTS[conn.provider].sync, GRANTS[conn.provider][use]].some((wanted) => wanted.every((s) => have.includes(s)));
}
// The calendar permissions in a token answer, spelled in full ("Calendars.Read" → Graph's address).
export const grantedIn = (provider: OAuthProvider, scope: string) =>
  scope
    .split(/\s+/)
    .map((s) => (provider === "microsoft" && /^Calendars\./i.test(s) ? `${M}${s}` : s))
    .filter((s) => (provider === "google" ? s === `${G}calendar` || s.startsWith(`${G}calendar.`) : s.startsWith(`${M}Calendars.`)));
// Connected for booking pages only (#1666): its rights do not reach a sync.
export const NOT_FOR_SYNC = "Dieses Konto ist bisher nur für die Terminbuchung freigegeben. Melde dich unter „Kalender verbinden“ noch einmal bei Google oder Microsoft an, um es zu synchronisieren.";

// What a CalDAV connection keeps, sealed as one value in refresh_token: the
// address the person typed, the calendar home found from it, and the
// credentials. Requests go only to the home's origin.
// Cache the principal and calendar-user-address-set returned by CalDAV (#1035).
export type CalDavSecret = { server: string; home: string; username: string; password: string; principal?: string; addresses?: string[]; addressesAt?: number };
export const caldavAad = (connectionId: string) => `calendar-sync-caldav:${connectionId}`;
export const CALDAV_REJECTED = "Der CalDAV-Server hat Benutzername oder App-Passwort abgelehnt. Bitte neu verbinden.";
export function caldavSecret(conn: ConnectionRow): CalDavSecret {
  try {
    const secret: CalDavSecret = JSON.parse(openSecret(conn.refresh_token, caldavAad(conn.id)));
    if (secret.home && secret.username && z.string().safeParse(secret.password).success) return secret;
  } catch {}
  throw new HttpError(409, CALDAV_REJECTED);
}
// The calendar of a mapping, on the connection's server.
export function davCalendar(secret: CalDavSecret, calendarId: string) {
  const url = canonicalUrl(calendarId, secret.home);
  if (!url) throw new HttpError(400, "Unbekannter Kalender.");
  return url.endsWith("/") ? url : `${url}/`;
}

/* ---------- Connections and mappings ---------- */

const connectionIdSchema = z.uuid();
export async function ownConnection(user: Identity, connectionId: string | null) {
  const [conn] = await orm
    .select({ ...getTableColumns(calendarConnectionsTable), provider: sql<CalendarSyncProvider>`${calendarConnectionsTable.provider}` })
    .from(calendarConnectionsTable)
    .where(and(eq(calendarConnectionsTable.id, connectionIdSchema.parse(connectionId)), eq(calendarConnectionsTable.user_id, user.id)))
    .limit(1);
  if (!conn) throw new HttpError(404, "Kalenderverbindung nicht gefunden.");
  return conn;
}
export const databaseOf = async (pageId: string) =>
  (await orm.select({ fields: databasesTable.fields, views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0];
export async function viewsOf(pageId: string) {
  const d = await databaseOf(pageId);
  if (!d) throw new HttpError(400, "Keine Datenbank.");
  const fields: Field[] = JSON.parse(d.fields);
  const views: View[] = JSON.parse(d.views);
  return { fields, views };
}
const dropMapping = async (mappingId: string) => await orm.delete(calendarSyncMappingsTable).where(eq(calendarSyncMappingsTable.id, mappingId));
const mappingInput = z.object({
  connectionId: connectionIdSchema,
  calendarId: z.string().min(1).max(1000),
  calendarName: z.string().max(300).optional(),
  // The calendar is already synced with another view of the caller (#964):
  // move that sync here instead of refusing.
  move: z.boolean().optional(),
});
// The view it syncs with, or a database made with the sync (#1752).
const mappingPlace = z.union([z.object({ newDatabase: newCalendarDatabase }), z.object({ newDatabase: z.undefined().optional(), pageId: z.uuid(), viewId: z.string().min(1).max(100) })]);
// One external calendar per view and person; a calendar belongs to one view.
export async function saveCalendarMapping(user: Identity, input: Parameters<CommandRunner>[1]) {
  const b = mappingInput.parse(input);
  const place = mappingPlace.parse(input);
  const conn = await ownConnection(user, b.connectionId);
  if (!allows(conn, "sync")) throw new HttpError(409, NOT_FOR_SYNC);
  // A CalDAV calendar is an address on the connection's server.
  if (conn.provider === "caldav") b.calendarId = davCalendar(caldavSecret(conn), b.calendarId);
  const { pageId, viewId } = place.newDatabase ? await createCalendarDatabase(user, place.newDatabase) : place;
  const page = await requirePage(user, pageId, true);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireUnlocked(user, page);
  const { fields, views } = await viewsOf(page.id);
  const view = views.find((v) => v.id === viewId);
  if (!view) throw new HttpError(404, "Ansicht nicht gefunden.");
  if (!scheduleFields(fields, view).start) throw new HttpError(400, "Diese Ansicht hat kein Datum.");
  const [taken] = await orm
    .select({ id: calendarSyncMappingsTable.id, page_id: calendarSyncMappingsTable.page_id, view_id: calendarSyncMappingsTable.view_id })
    .from(calendarSyncMappingsTable)
    .where(and(eq(calendarSyncMappingsTable.connection_id, conn.id), eq(calendarSyncMappingsTable.calendar_id, b.calendarId)))
    .limit(1);
  const elsewhere = taken && (taken.page_id !== page.id || taken.view_id !== view.id) ? taken : null;
  if (elsewhere && !b.move) throw new HttpError(409, "Dieser Kalender ist schon mit einer anderen Ansicht verbunden.");
  const [current] = await orm
    .select({ id: calendarSyncMappingsTable.id, connection_id: calendarSyncMappingsTable.connection_id, calendar_id: calendarSyncMappingsTable.calendar_id })
    .from(calendarSyncMappingsTable)
    .where(and(eq(calendarSyncMappingsTable.user_id, user.id), eq(calendarSyncMappingsTable.page_id, page.id), eq(calendarSyncMappingsTable.view_id, view.id)))
    .limit(1);
  if (elsewhere) {
    // The connection is the caller's, so the sync it is taken by is theirs too.
    if (current) await dropMapping(current.id);
    if (elsewhere.page_id === page.id) {
      // Another view of the same database (a deleted or duplicated one): the
      // records are the same, so the links and the sync state stay.
      await orm
        .update(calendarSyncMappingsTable)
        .set({ view_id: view.id, calendar_name: b.calendarName || "", last_error: null, failures: 0, next_at: 0 })
        .where(eq(calendarSyncMappingsTable.id, elsewhere.id));
      return { id: elsewhere.id };
    }
    // Another database: its records are not these, so the sync starts anew.
    await dropMapping(elsewhere.id);
  }
  if (current && current.connection_id === conn.id && current.calendar_id === b.calendarId) {
    await orm.update(calendarSyncMappingsTable).set({ calendar_name: b.calendarName || "" }).where(eq(calendarSyncMappingsTable.id, current.id));
    return { id: current.id };
  }
  if (current) await dropMapping(current.id);
  const mid = id();
  await orm.insert(calendarSyncMappingsTable).values({
    id: mid,
    connection_id: conn.id,
    user_id: user.id,
    page_id: page.id,
    view_id: view.id,
    calendar_id: b.calendarId,
    calendar_name: b.calendarName || "",
    created_at: Date.now(),
  });
  return { id: mid };
}
export async function deleteCalendarMapping(user: Identity, input: Parameters<CommandRunner>[1]) {
  const mid = z.object({ id: z.uuid() }).parse(input).id;
  if (!(await changed(orm.delete(calendarSyncMappingsTable).where(and(eq(calendarSyncMappingsTable.id, mid), eq(calendarSyncMappingsTable.user_id, user.id))))))
    throw new HttpError(404, "Kalenderzuordnung nicht gefunden.");
}
export async function disconnectCalendar(user: Identity, input: Parameters<CommandRunner>[1]) {
  const cid = z.object({ connectionId: connectionIdSchema }).parse(input).connectionId;
  if (!(await changed(orm.delete(calendarConnectionsTable).where(and(eq(calendarConnectionsTable.id, cid), eq(calendarConnectionsTable.user_id, user.id))))))
    throw new HttpError(404, "Kalenderverbindung nicht gefunden.");
  await audit(user.id, "calendar.disconnect", cid);
}
