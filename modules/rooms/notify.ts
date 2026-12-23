// What an event's organizer hears about its room (#1472): the room was
// given back because nobody checked in, somebody else has it at the event's
// new time, its external calendar took it, or it no longer exists. The event itself stays as it is. In the
// inbox (kind "meeting", so the person's choice for meetings applies).
import { id as newId, one, run } from "@/modules/platform/db";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { meetingWhen, meetingWhenParams } from "@/modules/shared/when-text";
import { localeTag } from "@/modules/i18n/i18n";
import { userClockHours } from "@/modules/notifications/user-clock";
import { userLocale } from "@/modules/platform/user-locale";
import { MINUTE, type BookingRow, type RoomRow } from "./store";

export async function tellOrganizer(booking: BookingRow, room: Pick<RoomRow, "name" | "time_zone">, reason: "checkin" | "taken" | "removed" | "external" | "overlap", time: { start: number; end: number }) {
  if (!booking.organizer_id) return;
  const user = await one<{ disabled: number }>("SELECT disabled FROM users WHERE id=?", booking.organizer_id);
  if (!user || user.disabled) return;
  const locale = await userLocale(booking.organizer_id);
  // Only a meeting's title: a record's may be nobody's business outside its
  // database (a PIN, an encrypted space); the notice leads there.
  const meeting = booking.meeting_id ? (await one<{ title: string }>("SELECT title FROM sched_meetings WHERE id=?", booking.meeting_id))?.title : undefined;
  const minutes = Math.round((time.end - time.start) / MINUTE);
  await run(
    `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,'meeting',?,${NOTIFICATION_FIELD_VALUES})`,
    newId(),
    booking.organizer_id,
    // The inbox, push and e-mail word it anew from the params (modules/notifications/notification-display.ts).
    `Raum ${room.name}: ${{ checkin: "wieder freigegeben", taken: "schon belegt", removed: "gibt es nicht mehr", external: "im externen Kalender belegt", overlap: "im externen Kalender belegt" }[reason]}`,
    booking.row_id ? booking.page_id : null,
    booking.row_id,
    booking.meeting_id ? `#meeting/${booking.meeting_id}` : null,
    ...notificationFields({
      subtype: "room_released",
      params: {
        reason,
        room: room.name,
        meeting,
        when: meetingWhen(time.start, minutes, room.time_zone, localeTag(locale), await userClockHours(booking.organizer_id, locale)),
        ...meetingWhenParams(time.start, minutes, room.time_zone),
      },
    }),
  );
}
