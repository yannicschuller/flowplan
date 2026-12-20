"use client";
// What the calendar sync shows outside the settings too (the database's
// "Kalendersynchronisation" dialog, the connect wizard): the provider's
// name, when it last synced, where a sync stands. Kept apart from
// components/calendar-connections.tsx so a database page does not load
// the whole settings list.
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { serverMessage } from "@/lib/server-message";
import { useT } from "./i18n";
import { mappingState, unsyncedCount, type CalendarSyncMapping } from "@/lib/calendar-sync-view";

export type { CalendarSyncStatus } from "@/lib/calendar-sync-view";

export const providerName = (provider: string) => (provider === "google" ? "Google Calendar" : provider === "caldav" ? "CalDAV" : "Microsoft Outlook / 365");
export const syncedAt = (ms: number | null) =>
  ms ? new Date(ms).toLocaleString(LOCALE_TAG, clockOptions({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })) : "–";

// Where a sync stands (#964): paused while its database is in the trash or
// its view is gone, the error of the last run with the next try, or fine.
export function MappingStatus({ mapping: m }: { mapping: CalendarSyncMapping }) {
  const t = useT();
  const state = mappingState(m);
  if (state === "paused")
    return (
      <span className="error calendar-sync-error">
        {m.pageDeleted
          ? t("Pausiert: Die Datenbank liegt im Papierkorb.", "Paused: the database is in the trash.")
          : t("Pausiert: Die Ansicht gibt es nicht mehr oder sie hat kein Datum.", "Paused: the view is gone or has no date.")}
      </span>
    );
  // Records left out are said, never skipped silently (#965).
  const left = unsyncedCount(m);
  const unsynced = left > 0 && (
    <span className="muted calendar-sync-unsynced">
      {left === 1 ? t("1 Eintrag übersprungen", "1 record skipped") : t(`${left} Einträge übersprungen`, `${left} records skipped`)}:{" "}
      {[
        m.unsynced["no-start"] && t("Ende ohne Beginn", "an end without a start"),
        m.unsynced["invalid-date"] && t("ungültiges Datum", "an invalid date"),
      ]
        .filter(Boolean)
        .join(", ")}
    </span>
  );
  if (state === "error")
    return (
      <>
        <span className="error calendar-sync-error">
          {serverMessage(m.lastError!)}
          {m.nextAt > Date.now() && ` · ${t("nächster Versuch", "next try")} ${syncedAt(m.nextAt)}`}
        </span>
        {unsynced}
      </>
    );
  return unsynced || null;
}
