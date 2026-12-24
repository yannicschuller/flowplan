// After the appointment (#1667): "did not show up" and its undo, the
// e-mails afterwards, and the numbers.
//
// An e-mail goes out at most once each and only while the visitor's details
// are still there: the row is marked in the same transaction that queues
// the mail (thanked_at, no_show_mailed_at), and only if nobody marked it
// before. Whether one is planned is decided early – for "thank you" with the
// booking (thanks_minutes), for "did not show up" with the mark
// (no_show_mail_at, a few minutes later, so it can be undone) –, so
// switching a mail on never writes to people of earlier appointments;
// switching it off stops what is still planned.
import { z } from "zod";
import { all, audit, lockFor, one, run, transaction } from "@/modules/platform/db";
import type { Identity } from "@/modules/shared/types";
import { moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { readConfig, type TypeConfig } from "./config";
import { mailAfterwards } from "./mails";
import { fail, requireOwn, uuid } from "./own";
import { NO_SHOW_UNDO_MINUTES, type BookingNumbers } from "./shared";
import { dayOf } from "./slots";
import { HOSTED, bookingById, hostsOf, type BookingRow } from "./store";

const MINUTE = 60_000,
  DAY = 86_400_000;
const configOf = async (typeId: string | null): Promise<TypeConfig | null> => {
  const type = typeId ? await one<{ config: string }>("SELECT config FROM appt_types WHERE id=?", typeId) : null;
  return type ? readConfig(type.config) : null;
};

const noShowInput = z.object({ bookingId: uuid, noShow: z.boolean() });
export async function setNoShow(user: Identity, input: Parameters<typeof noShowInput.parse>[0], now = Date.now()) {
  const { bookingId, noShow } = noShowInput.parse(input);
  const own = await bookingById(bookingId);
  if (!own || !(await hostsOf(own)).includes(user.id)) return fail(404, "Diese Buchung gibt es nicht (mehr).");
  await requireOwn(user, own.workspace_id);
  return await transaction(async () => {
    await lockFor(`appointment-booking:${own.id}`);
    const b = (await bookingById(bookingId)) ?? fail(404, "Diese Buchung gibt es nicht (mehr).");
    if (b.state !== "confirmed" || b.ends_at > now) return fail(409, "Das geht erst, wenn der Termin vorbei ist.");
    if (noShow === !!b.no_show_at) return { ok: true, mailAt: b.no_show_mail_at };
    const mailAt = noShow && !b.no_show_mailed_at && (await configOf(b.type_id))?.noShowMail.on ? now + NO_SHOW_UNDO_MINUTES * MINUTE : null;
    await run("UPDATE appt_bookings SET no_show_at=?,no_show_mail_at=? WHERE id=?", noShow ? now : null, mailAt, b.id);
    await audit(user.id, "appointments.noShow", b.id, noShow ? "on" : "off");
    return { ok: true, mailAt };
  });
}

// With the reminders' round. Up to a day late (the server was down), then
// not at all: a thank-you days later is worse than none.
export async function mailsAfterwards(now = Date.now()) {
  let sent = 0;
  const due = async (kind: "thanks" | "noShow", where: string, mark: string) => {
    const rows = await all<BookingRow>(`SELECT b.* FROM appt_bookings b LEFT JOIN users u ON u.id=b.host_id JOIN appt_visitors v ON v.booking_id=b.id WHERE COALESCE(u.disabled,0)=0 AND ${where} LIMIT 500`, now, now - DAY);
    for (const row of rows) {
      const config = await configOf(row.type_id);
      if (!config?.[kind === "thanks" ? "thanksMail" : "noShowMail"].on || (await moduleOffIn("appointments", row.workspace_id))) continue;
      try {
        await transaction(async () => {
          if (!(await run(mark, now, row.id)).changes) return;
          const b = await bookingById(row.id);
          if (!b) return;
          await mailAfterwards(b, kind, config[kind === "thanks" ? "thanksMail" : "noShowMail"].text);
          sent++;
        });
      } catch (error) {
        console.error("Appointment e-mail failed", error);
      }
    }
  };
  const thanks = "state='confirmed' AND thanked_at IS NULL AND no_show_at IS NULL AND no_show_mailed_at IS NULL";
  await due("thanks", `${thanks} AND b.thanks_minutes IS NOT NULL AND b.ends_at+b.thanks_minutes*${MINUTE}<=? AND b.ends_at+b.thanks_minutes*${MINUTE}>?`, `UPDATE appt_bookings SET thanked_at=? WHERE id=? AND ${thanks}`);
  await due("noShow", "b.state='confirmed' AND b.no_show_mailed_at IS NULL AND b.no_show_mail_at<=? AND b.no_show_mail_at>?", "UPDATE appt_bookings SET no_show_mailed_at=? WHERE id=? AND state='confirmed' AND no_show_mailed_at IS NULL AND no_show_mail_at IS NOT NULL");
  return sent;
}

// Per type and month of the appointment, in the type's time zone. Counted
// from the bookings' rows, which stay without anything about the visitor:
// nothing to keep in step, and an undone "did not show up" is gone at once.
// A person's are those of every booking they were part of; a team page's
// (#1656) those booked on it, without who had them, so they survive a
// member who left. Cancelled
// after it was over – the meeting was tidied away – is no cancellation.
export async function bookingNumbers(whose: { userId: string } | { teamId: string }, workspaceId: string, now: number): Promise<BookingNumbers[]> {
  const rows = await all<Pick<BookingRow, "type_id" | "type_name" | "state" | "starts_at" | "ends_at" | "since" | "moves" | "no_show_at"> & { name: string | null; config: string | null }>(
    `SELECT b.type_id,b.type_name,b.state,b.starts_at,b.ends_at,b.since,b.moves,b.no_show_at,t.name,t.config FROM appt_bookings b LEFT JOIN appt_types t ON t.id=b.type_id
     WHERE ${"teamId" in whose ? "b.team_id=?" : HOSTED} AND b.workspace_id=? AND b.state<>'held' AND b.starts_at>? ORDER BY b.starts_at DESC,b.id LIMIT 20000`,
    ...("teamId" in whose ? [whose.teamId] : [whose.userId, whose.userId]),
    workspaceId,
    now - 366 * DAY,
  );
  const zones = new Map<string, string>();
  const out = new Map<string, BookingNumbers>();
  for (const b of rows) {
    if (b.type_id && !zones.has(b.type_id)) zones.set(b.type_id, readConfig(b.config).timeZone);
    const month = dayOf(Number(b.starts_at), zones.get(b.type_id ?? "") ?? "UTC").toString().slice(0, 7);
    // A deleted type goes by the name its bookings had.
    const key = `${month}/${b.type_id ?? `:${b.type_name}`}`;
    const n = out.get(key) ?? { typeId: b.type_id, type: b.name ?? b.type_name, month, bookings: 0, cancellations: 0, moves: 0, noShows: 0 };
    n.bookings++;
    if (b.state === "cancelled" && Number(b.since) < Number(b.ends_at)) n.cancellations++;
    n.moves += Number(b.moves);
    if (b.no_show_at) n.noShows++;
    out.set(key, n);
  }
  return [...out.values()];
}
