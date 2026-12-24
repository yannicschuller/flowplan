// Who of a team has a booking (#1656): choosing one of the members who are
// free, giving a booking to somebody else later, and what happens when a
// member leaves the workspace.
//
// Giving it away keeps the meeting – its address, its call and its calendar
// id (uid) with a higher sequence number –, so the visitor's calendar
// changes the entry it has. Refused with one sentence whatever the reason:
// nobody learns why a colleague cannot.
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { all, audit, one, run, transaction } from "@/modules/platform/db";
import type { BookingTeam } from "@/modules/calls/meeting-bookings";
import { fullMember, meetingRow } from "@/modules/calls/meetings";
import type { Identity } from "@/modules/shared/types";
import { knownFree } from "./calendars";
import { defaultConfig } from "./config";
import { bookingHanded } from "./events";
import { askCalendars, freeHosts, lockTurn, type Asked } from "./free";
import { mailVisitor, tellHost } from "./mails";
import { fail, mayManage, uuid } from "./own";
import { HOSTED, bookingById, hostsOf, identityOf, type Booking, type Host, type Offer } from "./store";

const MINUTE = 60_000,
  DAY = 86_400_000;
// "Evenly" looks back this far: who joins later does not have to catch up
// with everything the others ever had.
const SPREAD_MS = 30 * DAY;
const CANNOT = "Dieses Mitglied kann den Termin nicht übernehmen.";
const NOBODY = "Gerade kann niemand sonst aus dem Team diesen Termin übernehmen.";

// ---- In turn ----

// Of those who are free: the highest priority, then who had the fewest
// bookings of this type lately, then whose last one is longest ago. In the
// type's turn (./free.ts), so two bookings at once are counted one by one.
export async function nextHost(typeId: string | null, hosts: Pick<Host, "id" | "priority">[], free: string[], now: number, except = ""): Promise<string | undefined> {
  const had = new Map(
    (
      await all<{ host_id: string; n: number; last: number }>(
        `SELECT host_id,COUNT(*) n,MAX(created_at) last FROM appt_bookings WHERE type_id=? AND id<>? AND host_id IS NOT NULL AND created_at>? AND (state='confirmed' OR (state='held' AND hold_until>?)) GROUP BY host_id`,
        typeId ?? "",
        except,
        now - SPREAD_MS,
        now,
      )
    ).map((r) => [r.host_id, { n: Number(r.n), last: Number(r.last) }]),
  );
  const of = (h: { id: string }) => had.get(h.id) ?? { n: 0, last: 0 };
  return hosts.filter((h) => free.includes(h.id)).sort((a, b) => b.priority - a.priority || of(a).n - of(b).n || of(a).last - of(b).last || (a.id < b.id ? -1 : 1))[0]?.id;
}
// Who takes a new booking: everyone, or the next one in turn.
export const chosenHosts = async (o: Offer, free: string[], now: number, except?: string): Promise<string[]> => (o.together || !o.team ? o.hosts.map((h) => h.id) : [(await nextHost(o.type.id, o.hosts, free, now, except))!]);
// Who a booking is with, written down: its organiser and the others.
export async function setHosts(bookingId: string, hosts: string[]) {
  await run("UPDATE appt_bookings SET host_id=? WHERE id=?", hosts[0] ?? null, bookingId);
  await run("DELETE FROM appt_booking_hosts WHERE booking_id=?", bookingId);
  for (const id of hosts.slice(1)) await run("INSERT INTO appt_booking_hosts(booking_id,user_id) VALUES(?,?)", bookingId, id);
}

// ---- Handing it over ----

// Members of its team who said yes and could have it, the hosts of its type
// first. Not whether they are free.
async function candidates(b: Booking): Promise<{ id: string; name: string }[]> {
  if (!b.team_id) return [];
  const hosts = await hostsOf(b);
  const rows = await all<{ id: string; name: string }>(
    `SELECT u.id,u.name FROM appt_members am JOIN appt_pages p ON p.id=am.page_id JOIN users u ON u.id=am.user_id AND u.disabled=0 JOIN members m ON m.workspace_id=p.workspace_id AND m.user_id=u.id
      WHERE am.page_id=? AND am.hosts=1 AND am.agreed_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=p.workspace_id AND g.user_id=u.id)
      ORDER BY CASE WHEN EXISTS(SELECT 1 FROM appt_hosts h WHERE h.type_id=? AND h.user_id=u.id) THEN 0 ELSE 1 END,u.name,u.id`,
    b.team_id,
    b.type_id ?? "",
  );
  return rows.filter((r) => !hosts.includes(r.id));
}
export async function teamOf(b: Booking, now = Date.now()): Promise<BookingTeam | null> {
  if (!b.team_id) return null;
  const hosts: { id: string; name: string }[] = [];
  for (const id of await hostsOf(b)) {
    const who = await identityOf(id);
    if (who) hosts.push({ id: who.id, name: who.name });
  }
  const name = (await one<{ title: string }>("SELECT title FROM appt_pages WHERE id=?", b.team_id))?.title ?? "";
  return { name, hosts, others: b.state === "confirmed" && b.starts_at > now ? await candidates(b) : [] };
}
// Whether somebody has time for a booking as it is.
const askedOf = (b: Booking, hostIds: string[]): Asked => ({
  hostIds,
  every: false,
  workspaceId: b.workspace_id,
  typeId: b.type_id,
  team: true,
  config: { ...defaultConfig(), duration: Math.round((b.ends_at - b.starts_at) / MINUTE), bufferBefore: b.buffer_before, bufferAfter: b.buffer_after },
});

// The meeting, the rows, the calendars and everyone's mails; in the turn of
// both. `to`: null, one of several just leaves. `left`: not only the
// booking but the workspace – then there is nothing to tell them.
async function give(b: Booking, from: string, to: string | null, now: number, by: Identity | null, left = false) {
  const m = (await meetingRow(b.meeting_id!))!;
  const hosts = await hostsOf(b);
  const next = to ? hosts.map((id) => (id === from ? to : id)) : hosts.filter((id) => id !== from);
  await setHosts(b.id, next);
  await run("DELETE FROM sched_attendees WHERE meeting_id=? AND user_id IN (?,?)", m.id, from, next[0]);
  for (const id of next.slice(1))
    await run(
      "INSERT INTO sched_attendees(id,meeting_id,user_id,email,name,response,responded_at,nonce,created_at) VALUES(?,?,?,NULL,?,'accepted',?,?,?) ON CONFLICT DO NOTHING",
      randomUUID(),
      m.id,
      id,
      ((await identityOf(id))?.name ?? "").slice(0, 200),
      now,
      randomBytes(16).toString("base64url"),
      now,
    );
  await run("UPDATE sched_meetings SET organizer_id=?,sequence=sequence+1,updated_at=? WHERE id=?", next[0], now, m.id);
  await bookingHanded(b.id, from);
  const after = (await bookingById(b.id))!,
    meeting = (await meetingRow(m.id))!;
  await mailVisitor(after, meeting, "handed", { visitor: false });
  if (to) await tellHost(after, meeting, to, "handed", { visitor: false, actor: by });
  if (!left) await tellHost(after, meeting, from, "passed", { visitor: false, actor: by });
}

const input = z.object({ bookingId: uuid, from: uuid.optional(), to: uuid.nullable().default(null) });
// The booking, who gives it away and who could have it – for the members it
// is with and for who manages the team.
type Handover = Parameters<typeof input.parse>[0];
async function wanted(user: Identity, raw: Handover, now: number) {
  const a = input.parse(raw);
  const b = await bookingById(a.bookingId);
  const hosts = b ? await hostsOf(b) : [];
  if (!b?.team_id || !(await fullMember(user, b.workspace_id)) || !(hosts.includes(user.id) || (await mayManage(user, b.team_id)))) return fail(404, "Diese Buchung gibt es nicht (mehr).");
  if (b.state !== "confirmed" || !b.meeting_id || b.starts_at <= now) return fail(409, "Das geht nur bei kommenden Terminen.");
  const from = a.from ?? (hosts.includes(user.id) ? user.id : hosts[0]);
  if (!hosts.includes(from)) return fail(409, "Diese Buchung hat inzwischen jemand anderes.");
  const others = (await candidates(b)).map((c) => c.id);
  if (a.to && !others.includes(a.to)) return fail(400, CANNOT);
  return { b, from, one: !!a.to, others: a.to ? [a.to] : others };
}
// Before the transaction: whose calendars are free then.
export async function askHandover(user: Identity, raw: Handover, now = Date.now()): Promise<string[]> {
  const w = await wanted(user, raw, now);
  try {
    return await askCalendars(askedOf(w.b, w.others), w.b.starts_at, { now, except: w.b, settled: true });
  } catch {
    return fail(409, w.one ? CANNOT : NOBODY);
  }
}
// `to`: null, whoever is free and next in turn. `live`: who said they are
// free just now (askHandover); without it their last known calendars count.
export async function changeHost(user: Identity, raw: Handover, now = Date.now(), live?: string[]) {
  const first = await wanted(user, raw, now);
  return await transaction(async () => {
    await lockTurn({ team: true, typeId: first.b.type_id, hostIds: [...(await hostsOf(first.b)), ...first.others] });
    const w = await wanted(user, raw, now);
    // Moved meanwhile: nobody was asked about that time.
    if (w.b.starts_at !== first.b.starts_at) return fail(409, w.one ? CANNOT : NOBODY);
    const asked = w.others.filter((id) => first.others.includes(id) && (!live || live.includes(id)));
    const to = await somebody(w.b, asked, now, !live);
    if (!to) return fail(409, w.one ? CANNOT : NOBODY);
    await give(w.b, w.from, to, now, user);
    await audit(user.id, "appointments.host", w.b.id, "");
    return { ok: true, host: { id: to, name: (await identityOf(to))?.name ?? "" } };
  });
}
async function somebody(b: Booking, ids: string[], now: number, known: boolean): Promise<string | undefined> {
  let free = (await freeHosts(askedOf(b, ids), b.starts_at, b.starts_at + 1, { now, except: b, settled: true })).get(b.starts_at) ?? [];
  if (known) {
    const calendars: string[] = [];
    for (const id of free) if (await knownFree(id, b.starts_at - b.buffer_before * MINUTE, b.ends_at + b.buffer_after * MINUTE)) calendars.push(id);
    free = calendars;
  }
  // The type's hosts by priority, then the rest of the team.
  const rows = await all<{ user_id: string; priority: number }>("SELECT user_id,priority FROM appt_hosts WHERE type_id=?", b.type_id ?? "");
  const priority = new Map(rows.map((r) => [r.user_id, Number(r.priority)]));
  return await nextHost(b.type_id, free.map((id) => ({ id, priority: priority.get(id) ?? -1 })), free, now, b.id);
}

// ---- Leaving ----

// A member leaves the workspace or their account goes: their team bookings
// stay with the team. Upcoming ones go to somebody who is free – by what
// Flowplan knows, no calendar is asked inside this transaction –, past ones
// stay to be counted, with nobody. Returns the bookings nobody can take
// over; the caller cancels them. All turns at once, in their usual order.
export async function leaveTeams(userId: string, workspaceId: string | undefined, now: number): Promise<Booking[]> {
  const where = workspaceId ? [workspaceId] : [];
  // Also what several have since their team page was deleted.
  const mine = await all<{ id: string }>(`SELECT b.id FROM appt_bookings b WHERE (b.team_id IS NOT NULL OR EXISTS(SELECT 1 FROM appt_booking_hosts x WHERE x.booking_id=b.id)) AND ${HOSTED}${workspaceId ? " AND b.workspace_id=?" : ""} ORDER BY b.starts_at,b.id`, userId, userId, ...where);
  // Out of every team first: nobody hands anything to them.
  const pages = workspaceId ? "page_id IN (SELECT id FROM appt_pages WHERE workspace_id=?)" : "1=1";
  await run(`DELETE FROM appt_hosts WHERE user_id=? AND type_id IN (SELECT id FROM appt_types WHERE ${pages})`, userId, ...where);
  await run(`DELETE FROM appt_members WHERE user_id=? AND ${pages}`, userId, ...where);
  const upcoming = async (id: string) => {
    const b = await bookingById(id);
    return b?.state === "confirmed" && b.meeting_id && b.starts_at > now ? b : null;
  };
  const people = new Set([userId]);
  const types = new Set<string>();
  for (const { id } of mine) {
    const b = await upcoming(id);
    if (!b) continue;
    if (b.type_id) types.add(b.type_id);
    for (const other of [...(await hostsOf(b)), ...(await candidates(b)).map((c) => c.id)]) people.add(other);
  }
  for (const typeId of [...types].sort()) await lockTurn({ team: true, typeId, hostIds: [] });
  if (types.size || people.size > 1) await lockTurn({ team: false, typeId: null, hostIds: [...people] });
  const nobody: Booking[] = [];
  for (const { id } of mine) {
    const b = await upcoming(id);
    const hosts = b ? await hostsOf(b) : [];
    if (b && hosts.includes(userId)) {
      const to = hosts.length > 1 ? null : await somebody(b, (await candidates(b)).map((c) => c.id), now, true);
      if (to === undefined) nobody.push(b);
      else await give(b, userId, to, now, null, true);
      continue;
    }
    // Over, cancelled or only held: another of its hosts, or nobody.
    const row = await one<{ id: string; host_id: string | null }>("SELECT id,host_id FROM appt_bookings WHERE id=?", id);
    if (row) await setHosts(id, (await hostsOf(row)).filter((h) => h !== userId));
  }
  return nobody;
}
