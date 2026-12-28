// Booking pages when their member leaves the workspace, their account goes
// or merges with another, or the workspace is deleted (#1655). A team's
// bookings (#1656) stay with the team (./hosts.ts leaveTeams).
import { all, one, run } from "@/modules/platform/db";
import { announceMeeting, attendeesOf, meetingRow } from "@/modules/calls/meetings";
import { bookingCancelled } from "./events";
import { mailVisitor } from "./mails";
import { leaveTeams, setHosts } from "./hosts";
import { forgetVisitor } from "./rounds";
import { bookingById } from "./store";

// Upcoming bookings are cancelled and their visitors told; then the pages,
// types, bookings and everything visitors told are deleted. Before the
// membership goes, inside the transaction. A team's upcoming ones are only
// cancelled when nobody else of it can take them.
export async function endAppointments(where: { userId: string; workspaceId?: string } | { workspaceId: string; userId?: undefined }, now = Date.now()) {
  const nobody = where.userId ? await leaveTeams(where.userId, where.workspaceId, now) : [];
  const cond = [where.userId ? "host_id=? AND team_id IS NULL" : "", where.workspaceId ? "workspace_id=?" : ""].filter(Boolean).join(" AND ");
  const params = [where.userId, where.workspaceId].filter((x): x is string => !!x);
  const own = await all<{ id: string }>(`SELECT id FROM appt_bookings WHERE ${cond}`, ...params);
  const pages = cond.replace("host_id=? AND team_id IS NULL", "user_id=?");
  // Closed before the mails: they offer no page that is gone in a moment.
  await run(`UPDATE appt_pages SET enabled=0 WHERE ${pages}`, ...params);
  for (const { id } of [...nobody, ...own]) {
    const b = await bookingById(id);
    if (!b) continue;
    const m = b.meeting_id ? await meetingRow(b.meeting_id) : undefined;
    if (b.state === "confirmed" && m && b.starts_at > now) {
      await run("UPDATE sched_meetings SET sequence=sequence+1 WHERE id=?", m.id);
      const last = (await meetingRow(m.id))!;
      await mailVisitor(b, last, "cancelled", { visitor: false });
      await announceMeeting(last, { kind: "cancel", by: null }, (await attendeesOf(m.id)).filter((a) => a.email !== b.visitor.email));
      await bookingCancelled(m.id, now, "");
      await (await import("@/modules/calls/guests")).dropGuests(m.id);
      await (await import("@/modules/rooms/book")).leaveRoom(m.id);
      await run("DELETE FROM sched_meetings WHERE id=?", m.id);
      if (b.team_id) await setHosts(b.id, []);
    } else await forgetVisitor(b, b.visitor.name);
  }
  await run(`DELETE FROM appt_bookings WHERE ${cond}`, ...params);
  await run(`DELETE FROM appt_pages WHERE ${pages}`, ...params);
}

// Two accounts become one: the page moves; where the target has one in the
// same workspace, the types join it (its own addresses stay).
export async function mergeAppointments(from: string, to: string) {
  // The connected calendars move along (#1666); bookings go to one only.
  const own = "connection_id IN (SELECT id FROM calendar_connections WHERE user_id=?)";
  if (await one(`SELECT 1 FROM appt_calendars WHERE target=1 AND ${own}`, to)) {
    await run(`UPDATE appt_calendars SET target=0 WHERE ${own}`, from);
    await run(`DELETE FROM appt_calendars WHERE busy=0 AND target=0 AND ${own}`, from);
  }
  // Teams (#1656): in one of them twice is once, with what either had.
  for (const row of await all<{ page_id: string; hosts: number; manages: number; agreed_at: number | null }>("SELECT page_id,hosts,manages,agreed_at FROM appt_members WHERE user_id=?", from))
    await run(
      `INSERT INTO appt_members(page_id,user_id,hosts,manages,agreed_at,created_at) VALUES(?,?,?,?,?,?)
       ON CONFLICT(page_id,user_id) DO UPDATE SET hosts=CASE WHEN excluded.hosts=1 THEN 1 ELSE appt_members.hosts END,manages=CASE WHEN excluded.manages=1 THEN 1 ELSE appt_members.manages END,agreed_at=COALESCE(appt_members.agreed_at,excluded.agreed_at)`,
      row.page_id,
      to,
      row.hosts,
      row.manages,
      row.agreed_at,
      Date.now(),
    );
  await run("DELETE FROM appt_members WHERE user_id=?", from);
  // Both were hosts of the same booking.
  await run("DELETE FROM appt_booking_hosts WHERE (user_id=? AND booking_id IN (SELECT id FROM appt_bookings WHERE host_id=?)) OR (user_id=? AND booking_id IN (SELECT id FROM appt_bookings WHERE host_id=?))", from, to, to, from);
  for (const page of await all<{ id: string; workspace_id: string }>("SELECT id,workspace_id FROM appt_pages WHERE user_id=?", from)) {
    const mine = await one<{ id: string }>("SELECT id FROM appt_pages WHERE user_id=? AND workspace_id=?", to, page.workspace_id);
    if (!mine) {
      await run("UPDATE appt_pages SET user_id=? WHERE id=?", to, page.id);
      continue;
    }
    for (const type of await all<{ id: string; slug: string }>("SELECT id,slug FROM appt_types WHERE page_id=?", page.id))
      await run("UPDATE appt_types SET page_id=?,slug=? WHERE id=?", mine.id, await freeTypeSlug(mine.id, type.slug), type.id);
    await run("DELETE FROM appt_pages WHERE id=?", page.id);
  }
}
export async function freeTypeSlug(pageId: string, wanted: string) {
  let slug = wanted || "appointment";
  for (let n = 2; await one("SELECT 1 FROM appt_types WHERE page_id=? AND slug=?", pageId, slug); n++) slug = `${wanted || "appointment"}-${n}`;
  return slug;
}
