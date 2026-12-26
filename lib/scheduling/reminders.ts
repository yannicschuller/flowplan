// The meetings' round (#953), with the page reminders' worker on the
// cluster's leader (lib/page-reminders.ts pageReminderRound, every 20 s):
//   - the reminder: remind_min minutes before each occurrence, organiser
//     and members invited who did not decline get a notification (kind
//     "meeting") – once per occurrence (sched_sent);
//   - the minutes page of a series' occurrence once it starts;
//   - housekeeping: guests not seen for an hour, invited addresses of
//     meetings that ended more than 30 days ago (purgeEnded).
import { all, id as newId, one, run, transaction } from "../db";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "../notification-fields";
import { contentLocale } from "../content-locale";
import { userLocale } from "../user-locale";
import { ensureOccurrencePage, meetingHash, purgeEnded, ruleOf, timeOf, whenParams, whenText, type MeetingRow } from "./meetings";
import { userClockHours } from "../user-clock";
import { dropStale } from "./guests";
import { occurrenceStarts } from "./time";

const MINUTE = 60_000;
// A reminder that is this late (the server was down) is not sent any more.
const GRACE_MS = 5 * MINUTE;

export async function schedulingDueRound(now = Date.now()) {
  let fired = 0;
  const longest = (await one<{ n: number }>("SELECT MAX(remind_min) n FROM sched_meetings WHERE status='scheduled'"))?.n ?? 0;
  const rows = await all<MeetingRow>(
    "SELECT * FROM sched_meetings WHERE status='scheduled' AND starts_at<=? AND (ends_at IS NULL OR ends_at>?) LIMIT 5000",
    now + Number(longest) * MINUTE + MINUTE,
    now - GRACE_MS,
  );
  for (const m of rows) {
    const time = timeOf(m);
    // A series' occurrence that is running: its minutes page.
    if (ruleOf(m) && m.page_id)
      for (const start of occurrenceStarts(time, now, now + 1, 1))
        if (!(await one("SELECT 1 FROM sched_occurrences WHERE meeting_id=? AND start_ms=? AND page_id IS NOT NULL", m.id, start)))
          try {
            await transaction(async () => await ensureOccurrencePage(m, start, null));
          } catch (error) {
            console.error("Meeting minutes page failed", error);
          }
    // Starting within the reminder's time (or just started).
    for (const start of occurrenceStarts(time, now - GRACE_MS, now + m.remind_min * MINUTE + 1, 3)) {
      if (!m.remind_min || start - m.remind_min * MINUTE > now || start < now - GRACE_MS) continue;
      if (!(await run("INSERT INTO sched_sent(meeting_id,start_ms) VALUES(?,?) ON CONFLICT DO NOTHING", m.id, start)).changes) continue;
      const people = new Set<string>();
      if (m.organizer_id) people.add(m.organizer_id);
      for (const a of await all<{ user_id: string }>("SELECT user_id FROM sched_attendees WHERE meeting_id=? AND user_id IS NOT NULL AND response<>'declined'", m.id)) people.add(a.user_id);
      for (const userId of people) {
        const user = await one<{ disabled: number }>("SELECT disabled FROM users WHERE id=?", userId);
        if (!user || user.disabled) continue;
        const locale = (await userLocale(userId)) ?? contentLocale();
        await run(
          `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'meeting',?,${NOTIFICATION_FIELD_VALUES})`,
          newId(),
          userId,
          `Gleich: ${m.title}`,
          meetingHash(m.id),
          ...notificationFields({ subtype: "meeting_reminder", params: { meeting: m.title, when: whenText(m, locale, start, await userClockHours(userId, locale)), ...whenParams(m, start) } }),
        );
        fired++;
      }
    }
  }
  // Sent markers of occurrences long past.
  await run("DELETE FROM sched_sent WHERE start_ms<?", now - 2 * 86_400_000);
  await dropStale(null, now);
  await purgeEnded(now);
  // Booked appointments (#1655): their visitors' reminders, held times.
  fired += await (await import("../appointments/rounds")).appointmentsRound(now);
  // Files sent through links (#1661): one message per visit, what is forgotten.
  await (await import("../collect-visits")).collectRound(now);
  // Office editors nobody has open any more (#1664).
  await (await import("../office-sessions")).officeRound(now);
  await (await import("../office-live")).officeLiveRound(now);
  // Locks and leftovers of network drives (#1663).
  await (await import("../webdav-passwords")).webdavRound(now);
  return fired;
}
