// Booking pages when their member leaves the workspace, their account goes
// or merges with another, or the workspace is deleted (#1655).
import { all, one, run } from "../db";
import { announceMeeting, attendeesOf, meetingRow } from "../scheduling/meetings";
import { bookingCancelled } from "./events";
import { mailVisitor } from "./mails";
import { forgetVisitor } from "./rounds";
import { bookingById } from "./store";

// Upcoming bookings are cancelled and their visitors told; then the pages,
// types, bookings and everything visitors told are deleted. Before the
// membership goes, inside the transaction.
export async function endAppointments(where: { userId: string; workspaceId?: string } | { workspaceId: string; userId?: undefined }, now = Date.now()) {
  const cond = [where.userId ? "host_id=?" : "", where.workspaceId ? "workspace_id=?" : ""].filter(Boolean).join(" AND ");
  const params = [where.userId, where.workspaceId].filter((x): x is string => !!x);
  for (const { id } of await all<{ id: string }>(`SELECT id FROM appt_bookings WHERE ${cond}`, ...params)) {
    const b = await bookingById(id);
    if (!b) continue;
    const m = b.meeting_id ? await meetingRow(b.meeting_id) : undefined;
    if (b.state === "confirmed" && m && b.starts_at > now) {
      await run("UPDATE sched_meetings SET sequence=sequence+1 WHERE id=?", m.id);
      const last = (await meetingRow(m.id))!;
      await mailVisitor(b, last, "cancelled", { visitor: false });
      await announceMeeting(last, { kind: "cancel", by: null }, (await attendeesOf(m.id)).filter((a) => a.email !== b.visitor.email));
      await bookingCancelled(m.id, now, "");
      await (await import("../scheduling/guests")).dropGuests(m.id);
      await (await import("../rooms/book")).leaveRoom(m.id);
      await run("DELETE FROM sched_meetings WHERE id=?", m.id);
    } else await forgetVisitor(b, b.visitor.name);
  }
  await run(`DELETE FROM appt_bookings WHERE ${cond}`, ...params);
  await run(`DELETE FROM appt_pages WHERE ${cond.replace("host_id", "user_id")}`, ...params);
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
