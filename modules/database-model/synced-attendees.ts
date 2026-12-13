// Who attends the calendar events behind a record: the two-way calendar
// sync (modules/calendar/calendar-sync.ts) keeps them with each synced item,
// meeting notes (modules/meetings/meeting-notes.ts) list them.
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { calendarSyncItemsTable } from "@/modules/platform/db-schema/calendar-sync-items";

// Only the sync stores own, for addresses the record contributed at the last agreement (#1035).
export type Attendee = { email: string; name: string; own?: boolean };
// Attendees of the calendar events behind a record (meeting notes).
export async function syncedAttendees(rowId: string): Promise<Attendee[]> {
  const seen = new Map<string, Attendee>();
  for (const item of await orm
    .select({ attendees: calendarSyncItemsTable.attendees })
    .from(calendarSyncItemsTable)
    .where(eq(calendarSyncItemsTable.row_id, rowId)))
    try {
      const attendees: Attendee[] = JSON.parse(item.attendees);
      for (const a of attendees) if (a.email && !seen.has(a.email)) seen.set(a.email, { email: a.email, name: a.name || "" });
    } catch {}
  return [...seen.values()];
}
