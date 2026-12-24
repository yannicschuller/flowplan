// The meetings' round (#953), with the page reminders' worker on the
// cluster's leader (modules/notifications/page-reminders.ts pageReminderRound, every 20 s):
//   - the reminder: remind_min minutes before each occurrence, organiser
//     and members invited who did not decline get a notification (kind
//     "meeting") – once per occurrence (sched_sent);
//   - the minutes page of a series' occurrence once it starts;
//   - housekeeping: guests not seen for an hour, invited addresses of
//     meetings that ended more than 30 days ago (purgeEnded).
import { and, eq, isNotNull, lt, max, ne, sql } from "drizzle-orm";
import { all, id as newId, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { schedAttendeesTable } from "@/modules/platform/db-schema/sched-attendees";
import { schedMeetingsTable } from "@/modules/platform/db-schema/sched-meetings";
import { schedOccurrencesTable } from "@/modules/platform/db-schema/sched-occurrences";
import { usersTable } from "@/modules/platform/db-schema/users";
import { schedSentTable } from "./db-schema/sched-sent";
import { notificationFields } from "@/modules/platform/notification-fields";
import { contentLocale } from "@/modules/platform/content-locale";
import { userLocale } from "@/modules/platform/user-locale";
import { ensureOccurrencePage, purgeEnded, ruleOf, timeOf, whenParams, whenText, type MeetingRow } from "@/modules/calls/meetings";
import { meetingHash } from "@/modules/shared/meeting-rules";
import { userClockHours } from "@/modules/notifications/user-clock";
import { dropStale } from "@/modules/calls/guests";
import { occurrenceStarts } from "@/modules/shared/time";

const MINUTE = 60_000;
// A reminder that is this late (the server was down) is not sent any more.
const GRACE_MS = 5 * MINUTE;

async function occurrencePageMade(meetingId: string, start: number) {
  const o = schedOccurrencesTable;
  const found = await orm
    .select({ one: sql`1` })
    .from(o)
    .where(and(eq(o.meeting_id, meetingId), eq(o.start_ms, start), isNotNull(o.page_id)))
    .limit(1);
  return found.length > 0;
}

export async function schedulingDueRound(now = Date.now()) {
  let fired = 0;
  const [{ n: longest }] = await orm
    .select({ n: max(schedMeetingsTable.remind_min) })
    .from(schedMeetingsTable)
    .where(eq(schedMeetingsTable.status, "scheduled"));
  // Raw: the whole meeting row, read as a MeetingRow.
  const rows = await all<MeetingRow>(
    "SELECT * FROM sched_meetings WHERE status='scheduled' AND starts_at<=? AND (ends_at IS NULL OR ends_at>?) LIMIT 5000",
    now + Number(longest ?? 0) * MINUTE + MINUTE,
    now - GRACE_MS,
  );
  for (const m of rows) {
    const time = timeOf(m);
    // A series' occurrence that is running: its minutes page.
    if (ruleOf(m) && m.page_id)
      for (const start of occurrenceStarts(time, now, now + 1, 1))
        if (!(await occurrencePageMade(m.id, start)))
          try {
            await transaction(async () => await ensureOccurrencePage(m, start, null));
          } catch (error) {
            console.error("Meeting minutes page failed", error);
          }
    // Starting within the reminder's time (or just started).
    for (const start of occurrenceStarts(time, now - GRACE_MS, now + m.remind_min * MINUTE + 1, 3)) {
      if (!m.remind_min || start - m.remind_min * MINUTE > now || start < now - GRACE_MS) continue;
      if (!(await changes(orm.insert(schedSentTable).values({ meeting_id: m.id, start_ms: start }).onConflictDoNothing()))) continue;
      const people = new Set<string>();
      if (m.organizer_id) people.add(m.organizer_id);
      const a = schedAttendeesTable;
      for (const { user_id } of await orm
        .select({ user_id: a.user_id })
        .from(a)
        .where(and(eq(a.meeting_id, m.id), isNotNull(a.user_id), ne(a.response, "declined"))))
        people.add(user_id!);
      for (const userId of people) {
        const [user] = await orm.select({ disabled: usersTable.disabled }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
        if (!user || user.disabled) continue;
        const locale = (await userLocale(userId)) ?? contentLocale();
        const [actor_id, subtype, severity, params, excerpt] = notificationFields({ subtype: "meeting_reminder", params: { meeting: m.title, when: whenText(m, locale, start, await userClockHours(userId, locale)), ...whenParams(m, start) } });
        await orm.insert(notificationsTable).values({
          id: newId(),
          user_id: userId,
          body: `Gleich: ${m.title}`,
          page_id: null,
          kind: "meeting",
          link: meetingHash(m.id),
          actor_id,
          subtype,
          severity,
          params,
          excerpt,
        });
        fired++;
      }
    }
  }
  await orm.delete(schedSentTable).where(lt(schedSentTable.start_ms, now - 2 * 86_400_000));
  await dropStale(null, now);
  await purgeEnded(now);
  // Booked appointments (#1655): their visitors' reminders, held times.
  fired += await (await import("@/modules/appointments/rounds")).appointmentsRound(now);
  return fired;
}
