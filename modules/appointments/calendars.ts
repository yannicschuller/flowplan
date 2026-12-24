// A person's connected calendars and their booking pages (#1666): which of
// them count as busy, which one bookings are entered in, and when they are
// busy. The settings hold for the person, in every workspace.
//
//   overview   the free times a page lists: from busy times kept for two
//              minutes (appt_calendars.blocks)
//   isFree     a time being held or made firm: every calendar is asked
//              about exactly this time, right then
//
// Does a calendar not answer, its last known state counts for an hour at
// most; after that nothing can be booked. A visitor reads the same friendly
// sentence whatever the reason – not that a calendar is asked, nor which.
// Only start and end are kept, and they go with the connection.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { allows, ownConnection, type ConnectionRow } from "@/modules/calendar/calendar-mappings";
import { providerConfigured, REVOKED, type ConnectIntent } from "@/modules/calendar/calendar-sync";
import { all, audit, id as newId, one, run, transaction } from "@/modules/platform/db";
import { moduleOff, requireModule } from "@/modules/feature-modules/instance-modules";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import type { NotificationSubtype } from "@/modules/platform/notification-kinds";
import { mergeBlocks } from "@/modules/scheduling/freebusy";
import type { Identity } from "@/modules/shared/types";
import { busyIn, calendarsOf, type AccountCalendar } from "./calendar-api";
import { readConfig } from "./config";
import type { AppointmentCalendars } from "./shared";
import { clear, type Span } from "./slots";
import { HOSTED } from "./store";

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
// The overview's cache, and how soon a calendar that failed is tried again.
const FRESH_MS = 2 * MINUTE;
const RETRY_MS = MINUTE;
// The last known state counts this long.
export const LAST_KNOWN_MS = HOUR;
// Each request, and everything together, while a visitor waits.
const QUICK_MS = 5000;
const PATIENCE_MS = 8000;
const BRIEF_MS = 2500;
export const MAX_CALENDARS = 30;
export const NOT_NOW = "Gerade lassen sich hier keine Termine buchen. Bitte versuche es in ein paar Minuten noch einmal.";

export type CalendarRow = {
  id: string;
  connection_id: string;
  calendar_id: string;
  name: string;
  busy: number;
  target: number;
  blocks: string;
  from_ms: number;
  to_ms: number;
  fresh_at: number | null;
  tried_at: number | null;
  failed_since: number | null;
  notified_at: number | null;
  created_at: number;
};
type Except = { id: string; meeting_id: string | null } | undefined;

const calendarsWhere = async (userId: string, cond: string) =>
  await all<CalendarRow>(`SELECT c.* FROM appt_calendars c JOIN calendar_connections x ON x.id=c.connection_id WHERE x.user_id=? AND ${cond} ORDER BY c.created_at,c.name,c.id`, userId);
const busyCalendars = async (userId: string) => await calendarsWhere(userId, "c.busy=1");
// The calendar bookings go to, with its account.
export async function targetOf(userId: string) {
  const row = (await calendarsWhere(userId, "c.target=1"))[0];
  return row ?? null;
}
export const connectionById = async (id: string) => await one<ConnectionRow>("SELECT * FROM calendar_connections WHERE id=?", id);

// The types a person can be booked with: those of their own page first, then
// those of teams they agreed to (#1656).
const typesWith = async (userId: string) =>
  await all<{ config: string }>(
    `SELECT t.config FROM appt_types t JOIN appt_pages p ON p.id=t.page_id
      WHERE p.user_id=? OR EXISTS(SELECT 1 FROM appt_hosts h JOIN appt_members m ON m.page_id=p.id AND m.user_id=h.user_id AND m.hosts=1 AND m.agreed_at IS NOT NULL WHERE h.type_id=t.id AND h.user_id=?)
      ORDER BY CASE WHEN p.user_id IS NULL THEN 1 ELSE 0 END,t.enabled DESC,p.created_at,t.position,t.created_at,t.id`,
    userId,
    userId,
  );
// Where whole days begin for a person: the zone of their appointment types.
export async function personZone(userId: string) {
  const [type] = await typesWith(userId);
  return type ? readConfig(type.config).timeZone : "UTC";
}

// Never longer than `ms`, whatever a server does. An error that comes after
// that is the race's as well, nobody has to catch it.
class NotInTime extends Error {}
async function patient<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new NotInTime("Calendar did not answer in time")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// What the calendars say about [from, to), each account on its own.
async function ask(userId: string, rows: CalendarRow[], from: number, to: number, quick: boolean): Promise<Map<string, Span[] | Error>> {
  const out = new Map<string, Span[] | Error>();
  if (!rows.length) return out;
  const zone = await personZone(userId);
  // Calendar connections are switched off for the instance: no request.
  const off = await moduleOff("calendar");
  await Promise.all(
    [...new Set(rows.map((r) => r.connection_id))].map(async (cid) => {
      const mine = rows.filter((r) => r.connection_id === cid);
      try {
        const conn = await connectionById(cid);
        if (off || !conn || !allows(conn, "busy") || conn.last_error === REVOKED) throw new Error("Not connected");
        const work = busyIn({ ...conn, ...(quick && { quick: QUICK_MS }) }, mine.map((r) => r.calendar_id), from, to, zone);
        const found = quick ? await patient(PATIENCE_MS, work) : await work;
        for (const r of mine) out.set(r.id, found.get(r.calendar_id) ?? new Error("No answer"));
      } catch (error) {
        for (const r of mine) out.set(r.id, error instanceof Error ? error : new Error(String(error)));
      }
    }),
  );
  return out;
}

const storedBlocks = z.array(z.tuple([z.number(), z.number()]));
const blocksOf = (r: Pick<CalendarRow, "blocks">): Span[] => {
  try {
    return storedBlocks.parse(JSON.parse(r.blocks));
  } catch {
    return [];
  }
};
const lastKnown = (r: CalendarRow, now: number) => (r.fresh_at !== null && now - Number(r.fresh_at) <= LAST_KNOWN_MS ? blocksOf(r) : null);
const covers = (r: CalendarRow, from: number, to: number) => Number(r.from_ms) <= from && Number(r.to_ms) >= to;

// The booking being moved is in the calendar as well – entered by Flowplan
// or from the mail: its own time does not stand in its way. Only for those
// it is with: somebody taking it over may have something else then.
async function ownTime(userId: string, except: Except): Promise<Span | null> {
  const b = except && (await one<{ starts_at: number; ends_at: number }>(`SELECT b.starts_at,b.ends_at FROM appt_bookings b WHERE b.id=? AND b.state='confirmed' AND ${HOSTED}`, except.id, userId, userId));
  return b ? [Number(b.starts_at), Number(b.ends_at)] : null;
}
export function without(blocks: Span[], own: Span | null): Span[] {
  if (!own) return blocks;
  return blocks.flatMap(([s, e]) => {
    const rest: Span[] = [[s, Math.min(e, own[0])], [Math.max(s, own[1]), e]];
    return rest.filter(([a, b]) => b > a);
  });
}

// ---- A single time, live ----

export async function isFree(userId: string, start: number, end: number, except?: Except): Promise<boolean> {
  const rows = await busyCalendars(userId);
  if (!rows.length) return true;
  const answers = await ask(userId, rows, start, end, true);
  const own = await ownTime(userId, except);
  const now = Date.now();
  let free = true,
    silent = false;
  for (const r of rows) {
    const found = answers.get(r.id);
    const blocks = Array.isArray(found) ? found : covers(r, start, end) ? lastKnown(r, now) : null;
    if (!blocks) silent = true;
    else if (!clear(without(blocks, own), start, end)) free = false;
    // The overview knows it from now on, too.
    if (Array.isArray(found) && covers(r, start, end)) {
      const next = mergeBlocks([...without(blocksOf(r), [start, end]), ...found], Number(r.from_ms), Number(r.to_ms));
      const text = JSON.stringify(next);
      if (text !== r.blocks) await run("UPDATE appt_calendars SET blocks=? WHERE id=? AND blocks=?", text, r.id, r.blocks);
    }
  }
  if (free && silent) throw new HttpError(503, NOT_NOW);
  return free;
}

// ---- The overview ----

const runtime: typeof globalThis & { flowplanBusyReads?: Map<string, Promise<void>> } = globalThis;
const reads = (runtime.flowplanBusyReads ??= new Map());
// Reads the busy times of everything that can be booked at all. One read
// per person at a time; whoever comes meanwhile waits for it.
export async function refreshCalendars(userId: string, { quick = false, only }: { quick?: boolean; only?: string[] } = {}): Promise<void> {
  const running = reads.get(userId);
  if (running) return await running;
  const work = (async () => {
    const rows = (await busyCalendars(userId)).filter((r) => !only || only.includes(r.id));
    if (!rows.length) return;
    const now = Date.now();
    const types = await typesWith(userId);
    const horizon = Math.max(30, ...types.map((t) => readConfig(t.config).horizon));
    const from = now - DAY,
      to = now + (horizon + 2) * DAY;
    const answers = await ask(userId, rows, from, to, quick);
    for (const r of rows) {
      const found = answers.get(r.id);
      if (Array.isArray(found)) await run("UPDATE appt_calendars SET blocks=?,from_ms=?,to_ms=?,fresh_at=?,tried_at=?,failed_since=NULL WHERE id=? AND busy=1", JSON.stringify(found), from, to, now, now, r.id);
      else await run("UPDATE appt_calendars SET tried_at=?,failed_since=COALESCE(failed_since,?) WHERE id=? AND busy=1", now, now, r.id);
    }
  })().finally(() => reads.delete(userId));
  reads.set(userId, work);
  return await work;
}
const due = (r: CalendarRow, now: number) => r.tried_at === null || now - Number(r.tried_at) >= (r.failed_since === null ? FRESH_MS : RETRY_MS);

// Busy times for the list of free times, up to two minutes old. `brief`: one
// of several members (#1656) – a slow calendar holds up nobody for long, its
// last known state counts meanwhile and the answer is kept for the next.
export async function overview(userId: string, from: number, to: number, except?: Except, brief = false): Promise<Span[]> {
  let rows = await busyCalendars(userId);
  if (!rows.length) return [];
  const stale = rows.filter((r) => due(r, Date.now()));
  if (stale.length) {
    const work = refreshCalendars(userId, { quick: true, only: stale.map((r) => r.id) });
    if (brief)
      try {
        await patient(BRIEF_MS, work);
      } catch (error) {
        if (!(error instanceof NotInTime)) console.error("Appointment calendars", error instanceof Error ? error.message : error);
      }
    else await work;
    rows = await busyCalendars(userId);
  }
  const now = Date.now();
  const all: Span[] = [];
  for (const r of rows) {
    const blocks = lastKnown(r, now);
    if (!blocks) throw new HttpError(503, NOT_NOW);
    all.push(...blocks);
  }
  return without(mergeBlocks(all, from - DAY, to + DAY), await ownTime(userId, except));
}

// ---- Settings ----

export async function calendarSettings(user: Identity, now = Date.now()): Promise<AppointmentCalendars> {
  const connections = await all<ConnectionRow>("SELECT * FROM calendar_connections WHERE user_id=? ORDER BY created_at,id", user.id);
  const rows = await calendarsWhere(user.id, "(c.busy=1 OR c.target=1)");
  const off = await moduleOff("calendar");
  const synced = new Set((await all<{ connection_id: string }>("SELECT DISTINCT connection_id FROM calendar_sync_mappings WHERE user_id=?", user.id)).map((m) => m.connection_id));
  return {
    off,
    providers: (["google", "microsoft", "caldav"] as const).filter((p) => !off && providerConfigured(p)),
    accounts: connections.map((c) => ({
      id: c.id,
      provider: c.provider,
      account: c.account,
      reads: allows(c, "busy"),
      enters: allows(c, "enter"),
      ended: c.last_error === REVOKED || (c.provider === "caldav" && !!c.last_error),
      synced: synced.has(c.id),
    })),
    calendars: rows.map((r) => ({
      connection: r.connection_id,
      calendar: r.calendar_id,
      name: r.name,
      busy: !!r.busy,
      target: !!r.target,
      // Not reached; `closed`: for so long that nothing can be booked.
      failing: !!r.busy && r.failed_since !== null,
      closed: !!r.busy && (r.fresh_at === null || now - Number(r.fresh_at) > LAST_KNOWN_MS) && r.failed_since !== null,
    })),
  };
}

// The calendars of one account, to choose from.
export async function accountCalendars(user: Identity, connectionId: string | null): Promise<AccountCalendar[]> {
  await requireModule("calendar");
  const conn = await ownConnection(user, connectionId);
  if (!allows(conn, "busy")) throw new HttpError(409, NEEDS_ACCESS);
  return await calendarsOf({ ...conn, quick: 15_000 });
}
const NEEDS_ACCESS = "Für diesen Kalender fehlt K-Note noch eine Erlaubnis. Melde dich noch einmal bei deinem Konto an.";

const choice = z.object({ connection: z.uuid(), calendar: z.string().min(1).max(2000) });
const calendarsInput = z.object({ busy: z.array(choice).max(MAX_CALENDARS).optional(), target: choice.nullable().optional() });
type Choice = z.infer<typeof choice>;
const same = (a: Choice, b: Choice) => a.connection === b.connection && a.calendar === b.calendar;
// The whole list of busy calendars, the calendar bookings go to, or both.
// What is already booked stays where it was entered.
export async function setCalendars(user: Identity, input: Parameters<typeof calendarsInput.parse>[0]): Promise<AppointmentCalendars> {
  const b = calendarsInput.parse(input);
  if (user.demo) throw new HttpError(403, "Kalender lassen sich nur im Browser verbinden.");
  const have = await calendarsWhere(user.id, "1=1");
  const known = (c: Choice, field: "busy" | "target") => have.some((r) => r.connection_id === c.connection && r.calendar_id === c.calendar && r[field]);
  // New ones are looked up in their account: its name, and whether it is there.
  const names = new Map<string, AccountCalendar[]>();
  const nameOf = new Map<Choice, string>();
  for (const c of [...(b.busy ?? []).filter((c) => !known(c, "busy")), ...(b.target && !known(b.target, "target") ? [b.target] : [])]) {
    if (!names.has(c.connection)) names.set(c.connection, await accountCalendars(user, c.connection));
    const found = names.get(c.connection)!.find((x) => x.id === c.calendar);
    if (!found) throw new HttpError(404, "Diesen Kalender gibt es nicht (mehr).");
    nameOf.set(c, found.name.slice(0, 300));
    if (c === b.target) {
      if (!allows(await ownConnection(user, c.connection), "enter")) throw new HttpError(409, NEEDS_ACCESS);
      if (!found.writable) throw new HttpError(400, "In diesen Kalender darf K-Note nichts eintragen.");
    }
  }
  const added: string[] = [];
  const now = Date.now();
  await transaction(async () => {
    const put = async (c: Choice, field: "busy" | "target") => {
      await run(
        `INSERT INTO appt_calendars(id,connection_id,calendar_id,name,${field},created_at) VALUES(?,?,?,?,1,?) ON CONFLICT(connection_id,calendar_id) DO UPDATE SET ${field}=1,name=excluded.name`,
        newId(),
        c.connection,
        c.calendar,
        nameOf.get(c) ?? "",
        now,
      );
    };
    if (b.busy) {
      for (const r of have) if (r.busy && !b.busy.some((c) => same(c, { connection: r.connection_id, calendar: r.calendar_id }))) await forgetBusy(r.id);
      for (const c of b.busy)
        if (!known(c, "busy")) {
          await put(c, "busy");
          added.push(`${c.connection} ${c.calendar}`);
        }
    }
    if (b.target !== undefined) {
      for (const r of have) if (r.target && !(b.target && same(b.target, { connection: r.connection_id, calendar: r.calendar_id }))) await run("UPDATE appt_calendars SET target=0 WHERE id=?", r.id);
      if (b.target && !known(b.target, "target")) await put(b.target, "target");
    }
    // Neither one nor the other: nothing of it stays.
    await run("DELETE FROM appt_calendars WHERE busy=0 AND target=0 AND connection_id IN (SELECT id FROM calendar_connections WHERE user_id=?)", user.id);
  });
  await audit(user.id, "appointments.calendars", user.id, `${b.busy ? `busy ${b.busy.length}` : ""}${b.target !== undefined ? ` target ${b.target ? "on" : "off"}` : ""}`.trim());
  if (added.length) await refreshCalendars(user.id, { quick: true, only: (await busyCalendars(user.id)).filter((r) => added.includes(`${r.connection_id} ${r.calendar_id}`)).map((r) => r.id) });
  return await calendarSettings(user);
}
// Back from the provider's sign-in page: the calendar bookings were to go
// to, now that the account allows it. Another account than the one meant is
// connected and nothing more.
export async function calendarConnected(user: Identity, connectionId: string, intent: ConnectIntent) {
  if (intent.use !== "enter" || !intent.calendar || intent.connection !== connectionId) return;
  try {
    await setCalendars(user, { target: { connection: connectionId, calendar: intent.calendar } });
  } catch (error) {
    // The account is connected all the same; the settings show what is chosen.
    if (!(error instanceof HttpError)) throw error;
  }
}
const forgetBusy = async (id: string) => await run("UPDATE appt_calendars SET busy=0,blocks='[]',from_ms=0,to_ms=0,fresh_at=NULL,tried_at=NULL,failed_since=NULL,notified_at=NULL WHERE id=?", id);

// ---- In the background ----

export async function tellPerson(userId: string, n: { subtype: NotificationSubtype; body: string; link: string; params: Record<string, string> }) {
  await run(
    `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'meeting',?,${NOTIFICATION_FIELD_VALUES})`,
    randomUUID(),
    userId,
    n.body,
    n.link,
    ...notificationFields({ subtype: n.subtype, params: n.params }),
  );
}

// Flowplan's own last known answer for one time, without asking anybody:
// for a change inside a transaction (./hosts.ts).
export async function knownFree(userId: string, start: number, end: number): Promise<boolean> {
  const now = Date.now();
  return (await busyCalendars(userId)).every((r) => {
    const blocks = covers(r, start, end) ? lastKnown(r, now) : null;
    return !!blocks && clear(blocks, start, end);
  });
}

// People with an open booking page, their own or a team's: their calendars are read every quarter
// of an hour, so there is a last known state, and those not reached every
// five minutes. After an hour the person learns that nobody can book – once,
// not again before it worked in between and a day has passed.
export async function calendarsRound(now = Date.now()) {
  const people = await all<{ user_id: string }>(
    `SELECT DISTINCT x.user_id FROM appt_calendars c JOIN calendar_connections x ON x.id=c.connection_id JOIN users u ON u.id=x.user_id AND u.disabled=0
      WHERE c.busy=1 AND EXISTS(SELECT 1 FROM appt_pages p WHERE p.enabled=1 AND (p.user_id=x.user_id OR EXISTS(SELECT 1 FROM appt_members m WHERE m.page_id=p.id AND m.user_id=x.user_id AND m.hosts=1 AND m.agreed_at IS NOT NULL)))
        AND (c.tried_at IS NULL OR c.tried_at<? OR (c.failed_since IS NOT NULL AND c.tried_at<?)) LIMIT 500`,
    now - 15 * MINUTE,
    now - 5 * MINUTE,
  );
  for (let i = 0; i < people.length; i += 5)
    await Promise.all(
      people.slice(i, i + 5).map(async ({ user_id }) => {
        try {
          await refreshCalendars(user_id);
          await tellClosed(user_id, now);
        } catch (error) {
          console.error("Appointment calendars", error instanceof Error ? error.message : error);
        }
      }),
    );
}
async function tellClosed(userId: string, now: number) {
  const closed = (await busyCalendars(userId)).filter((r) => r.failed_since !== null && now - Number(r.failed_since) >= 5 * MINUTE && (r.fresh_at === null || now - Number(r.fresh_at) > LAST_KNOWN_MS));
  const fresh = closed.filter((r) => r.notified_at === null || (Number(r.notified_at) < Number(r.failed_since) && now - Number(r.notified_at) >= DAY));
  if (!fresh.length) return;
  for (const r of closed) await run("UPDATE appt_calendars SET notified_at=? WHERE id=?", now, r.id);
  await tellPerson(userId, { subtype: "booking_calendar", body: `Kalender nicht erreichbar: ${fresh[0].name}`, link: "#settings/appointments", params: { calendar: fresh[0].name } });
}
