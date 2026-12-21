"use client";
// A database filled from a calendar on a phone or Mac (modules/calendar/device-calendars.ts):
// the notice above its views, and which properties of which records the
// device keeps (read-only here).
import { DeviceMobile } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import type { DeviceCalendarData } from "@/modules/database-model/database-data";

// The type lives with the database data the views load (modules/database-model/database-data.ts).
export type { DeviceCalendarData };

// Whether the device keeps this property of this record (asked for every
// cell: the records as a set, once per load).
const rowSets = new WeakMap<DeviceCalendarData, Set<string>>();
export function deviceLocked(device: DeviceCalendarData | undefined, rowId: string, fieldId: string) {
  if (!device || !device.fields.includes(fieldId)) return false;
  let rows = rowSets.get(device);
  if (!rows) rowSets.set(device, (rows = new Set(device.rows)));
  return rows.has(rowId);
}

export function DeviceCalendarNotice({ device }: { device: DeviceCalendarData }) {
  const t = useT();
  const calendar = device.title || t("Kalender", "Calendar");
  const name = device.deviceName || t("deinem Gerät", "your device");
  return (
    <div className="device-calendar-notice" role="note">
      <DeviceMobile size={16} aria-hidden="true" />
      <span>{t(`Aus dem Kalender „${calendar}“ auf „${name}“ – Änderungen bitte dort.`, `From the calendar “${calendar}” on “${name}” – please make changes there.`)}</span>
    </div>
  );
}
