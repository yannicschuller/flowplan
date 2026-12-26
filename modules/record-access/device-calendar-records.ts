// The records of a device calendar (modules/calendar/device-calendars.ts) in Flowplan:
// which properties the device keeps, for the database view and for every
// write path (modules/workflows/automations.ts rowChanged). On its own, so the hooks of
// the write paths do not load the sync.
import { batchFact, inBatch } from "@/modules/platform/batch-facts";
import { all, one } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import type { Row } from "@/modules/shared/types";
import { shownCalendarColor } from "@/modules/shared/calendar-color";

// The fixed property ids of a device calendar database; these are the
// properties the device keeps.
export const DEVICE_FIELDS = { title: "title", start: "start", end: "end", location: "location", notes: "notes", url: "url" } as const;
export const DEVICE_FIELD_IDS: string[] = Object.values(DEVICE_FIELDS);

// For the database view (modules/api/api.ts pageData): where the records come from
// and which of them the device keeps.
export async function deviceCalendarPageData(pageId: string) {
  const link = await one<{ id: string; title: string; device_name: string; platform: string; last_sync_at: number | null; color: string | null; custom_color: string | null }>("SELECT * FROM device_calendar_links WHERE page_id=? AND unlinked_at IS NULL ORDER BY CASE WHEN standby_of IS NULL THEN 0 ELSE 1 END LIMIT 1", pageId);
  if (!link) return undefined;
  const rows = (await all<{ row_id: string }>("SELECT row_id FROM device_calendar_items WHERE link_id=?", link.id)).map((item) => item.row_id);
  return { title: link.title, deviceName: link.device_name, platform: link.platform, fields: DEVICE_FIELD_IDS, rows, lastSync: link.last_sync_at, color: shownCalendarColor(link) };
}
// The colours of the device calendars among these databases (#1737), for
// the sidebar's agenda and the start page's calendar. The caller only asks
// for databases the person may read.
export async function deviceCalendarColors(pageIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(pageIds)];
  const colors = new Map<string, string>();
  if (!ids.length) return colors;
  for (const link of await all<{ page_id: string; color: string | null; custom_color: string | null }>(
    `SELECT page_id,color,custom_color FROM device_calendar_links WHERE unlinked_at IS NULL AND standby_of IS NULL AND page_id IN (${ids.map(() => "?").join(",")})`,
    ...ids,
  )) {
    const color = shownCalendarColor(link);
    if (color) colors.set(link.page_id, color);
  }
  return colors;
}
// Refuses changes to the properties the device keeps (records of a linked
// device calendar). The sync itself writes as "system", without this check.
export async function assertDeviceCalendarWritable(pageId: string, rowId: string, before: Row["cells"], after: Row["cells"]) {
  // A batch asks once whether the database has any (modules/platform/batch-facts.ts).
  if (inBatch() && !(await batchFact(`device-calendar:${pageId}`, () => one("SELECT 1 FROM device_calendar_links WHERE page_id=? AND unlinked_at IS NULL LIMIT 1", pageId)))) return;
  const item = await one(
    "SELECT 1 FROM device_calendar_items i JOIN device_calendar_links l ON l.id=i.link_id WHERE i.row_id=? AND l.page_id=? AND l.unlinked_at IS NULL",
    rowId,
    pageId,
  );
  if (!item) return;
  for (const key of DEVICE_FIELD_IDS)
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
      throw new HttpError(409, "Dieser Termin kommt aus einem Gerätekalender und kann nur dort geändert werden.");
}
