// The meetings' round (#953), with the page reminders' worker on the
// cluster's leader (lib/page-reminders.ts pageReminderRound, every 20 s):
//   - the reminder: remind_min minutes before each occurrence, organiser
//     and members invited who did not decline get a notification (kind
//     "meeting") – once per occurrence (sched_sent);
//   - the reminder of an all-day meeting (#1994): the morning of its day or
//     the evening before, at that time of day in each person's own zone –
//     once per person and day (sched_day_sent);
//   - the minutes page of a series' occurrence once it starts;
//   - housekeeping: guests not seen for an hour, invited addresses of
//     meetings that ended more than 30 days ago (purgeEnded).
import { all, id as newId, one, run, transaction } from "../db";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "../notification-fields";
import { contentLocale } from "../content-locale";
import { userLocale } from "../user-locale";
import { ensureOccurrencePage, meetingHash, purgeEnded, ruleOf, timeOf, whenParams, whenText, type MeetingRow } from "./meetings";
import { deviceZone, userClockHours } from "../user-clock";
import { dropStale } from "./guests";
import { localToMs, msToLocal, occurrenceStarts } from "./time";
import { ALL_DAY_REMIND, addDays } from "../meeting-wizard";

const MINUTE = 60_000;
// A reminder that is this late (the server was down) is not sent any more.
const GRACE_MS = 5 * MINUTE;
// … a day's reminder is still of use an hour later.
const DAY_GRACE_MS = 60 * MINUTE;
// Zones are at most 26 hours apart, and the evening before is 6 hours early.
const DAYS_AROUND_MS = 2 * 86_400_000;

// The organiser and the members invited who did not decline.
async function remindedPeople(m: MeetingRow) {
  const people = new Set<string>();
  if (m.organizer_id) people.add(m.organizer_id);
  for (const a of await all<{ user_id: string }>("SELECT user_id FROM sched_attendees WHERE meeting_id=? AND user_id IS NOT NULL AND response<>'declined'", m.id)) people.add(a.user_id);
  const out: string[] = [];
  for (const userId of people) {
    const user = await one<{ disabled: number }>("SELECT disabled FROM users WHERE id=?", userId);
    if (user && !user.disabled) out.push(userId);
  }
  return out;
}
async function remind(m: MeetingRow, start: number, userId: string) {
  const locale = (await userLocale(userId)) ?? contentLocale();
  await run(
    `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'meeting',?,${NOTIFICATION_FIELD_VALUES})`,
    newId(),
    userId,
    m.all_day ? `Erinnerung: ${m.title}` : `Gleich: ${m.title}`,
    meetingHash(m.id),
    ...notificationFields({ subtype: "meeting_reminder", params: { meeting: m.title, when: whenText(m, locale, start, await userClockHours(userId, locale)), ...whenParams(m, start) } }),
  );
}

// When a person in `zone` is reminded of a whole day: a time of day there, so
// 9:00 stays 9:00 on a day with 23 or 25 hours.
export const dayReminderAt = (day: string, remindMin: number, zone: string) =>
  remindMin === ALL_DAY_REMIND.morning ? localToMs(`${day}T09:00`, zone) : localToMs(`${addDays(day, -1)}T18:00`, zone);

async function allDayReminders(now: number) {
  let fired = 0;
  const rows = await all<MeetingRow>(
    "SELECT * FROM sched_meetings WHERE status='scheduled' AND all_day=1 AND remind_min<>0 AND starts_at<=? AND (ends_at IS NULL OR ends_at>?) LIMIT 5000",
    now + DAYS_AROUND_MS,
    now - DAYS_AROUND_MS,
  );
  const zones = new Map<string, string | null>();
  for (const m of rows) {
    // The day as it is in the meeting's zone; it is that day for everyone.
    const days = occurrenceStarts(timeOf(m), now - DAYS_AROUND_MS, now + DAYS_AROUND_MS).map((start) => ({ start, day: msToLocal(start, m.time_zone).slice(0, 10) }));
    if (!days.length) continue;
    for (const userId of await remindedPeople(m)) {
      if (!zones.has(userId)) zones.set(userId, await deviceZone(userId));
      const zone = zones.get(userId) ?? m.time_zone;
      for (const { start, day } of days) {
        const at = dayReminderAt(day, m.remind_min, zone);
        if (now < at || now >= at + DAY_GRACE_MS) continue;
        if (!(await run("INSERT INTO sched_day_sent(meeting_id,user_id,day) VALUES(?,?,?) ON CONFLICT DO NOTHING", m.id, userId, day)).changes) continue;
        await remind(m, start, userId);
        fired++;
      }
    }
  }
  await run("DELETE FROM sched_day_sent WHERE day<?", new Date(now - 4 * 86_400_000).toISOString().slice(0, 10));
  return fired;
}

export async function schedulingDueRound(now = Date.now()) {
  let fired = 0;
  const longest = (await one<{ n: number }>("SELECT MAX(remind_min) n FROM sched_meetings WHERE status='scheduled' AND all_day=0"))?.n ?? 0;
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
    if (m.all_day) continue;
    // Starting within the reminder's time (or just started).
    for (const start of occurrenceStarts(time, now - GRACE_MS, now + m.remind_min * MINUTE + 1, 3)) {
      if (!m.remind_min || start - m.remind_min * MINUTE > now || start < now - GRACE_MS) continue;
      if (!(await run("INSERT INTO sched_sent(meeting_id,start_ms) VALUES(?,?) ON CONFLICT DO NOTHING", m.id, start)).changes) continue;
      for (const userId of await remindedPeople(m)) {
        await remind(m, start, userId);
        fired++;
      }
    }
  }
  fired += await allDayReminders(now);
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
