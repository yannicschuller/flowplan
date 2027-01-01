"use client";
// What the calendar sync shows outside the settings too (the database's
// "Kalendersynchronisation" dialog, the connect wizard): the provider's
// name, when it last synced, where a sync stands. Kept apart from
// components/calendar-connections.tsx so a database page does not load
// the whole settings list.
import { useCallback, useEffect, useRef } from "react";
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { serverMessage } from "@/lib/server-message";
import { useT } from "./i18n";
import { mappingState, syncEnd, unsyncedCount, type CalendarSyncMapping, type CalendarSyncStatus } from "@/lib/calendar-sync-view";

export type { CalendarSyncStatus } from "@/lib/calendar-sync-view";

export const providerName = (provider: string) => (provider === "google" ? "Google Calendar" : provider === "caldav" ? "CalDAV" : "Microsoft Outlook / 365");
export const syncedAt = (ms: number | null) =>
  ms ? new Date(ms).toLocaleString(LOCALE_TAG, clockOptions({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })) : "–";

const POLL_MS = 2000;
// Nothing seen of the sync for this long: it was cut off.
const PATIENCE_MS = 5 * 60_000;
export type SyncBefore = Pick<CalendarSyncMapping, "lastSyncAt" | "failures">;
// Syncs run on the server without the page: `follow` asks for the status
// (soon at first, then every two seconds) until the sync ended and says how
// (null: closed meanwhile, or nothing was heard of it); `seen` is called once
// the page had its first look. One found running, started elsewhere, is
// followed by itself. `load` puts the status on the page and returns it, null
// when it could not be read.
export function useSyncFollow(status: CalendarSyncStatus | null, load: () => Promise<CalendarSyncStatus | null>) {
  const followed = useRef(new Set<string>());
  const shown = useRef(true);
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const follow = useCallback(async (id: string, before: SyncBefore, seen?: () => void) => {
    followed.current.add(id);
    try {
      let heard = Date.now();
      for (let wait = 250; shown.current && Date.now() - heard < PATIENCE_MS; wait = Math.min(POLL_MS, wait * 2)) {
        const now = await latest.current();
        seen?.();
        const mapping = now?.mappings.find((m) => m.id === id);
        const end = now && syncEnd(before, mapping);
        if (end) return { end, error: mapping?.lastError ?? null };
        if (mapping?.syncing) heard = Date.now();
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
      return null;
    } finally {
      followed.current.delete(id);
    }
  }, []);
  useEffect(() => {
    for (const m of status?.mappings ?? []) if (m.syncing && !followed.current.has(m.id)) void follow(m.id, m);
  }, [status, follow]);
  return follow;
}

// How far a running sync is: "120 von 300" once the server counted.
export function SyncProgress({ syncing }: { syncing: CalendarSyncMapping["syncing"] }) {
  const t = useT();
  const { done, total } = syncing ?? {};
  const counted = typeof done === "number" && !!total;
  return (
    <div className="import-sources-progress">
      <progress max={1} value={counted ? done / total : undefined} aria-label={t("Synchronisieren …", "Syncing …")} />
      <span>{counted ? t(`Synchronisieren … ${done} von ${total}`, `Syncing … ${done} of ${total}`) : t("Synchronisieren …", "Syncing …")}</span>
    </div>
  );
}

// Where a sync stands (#964): paused while its database is in the trash or
// its view is gone, how far a run is, the error of the last one with the next
// try, or fine.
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
  if (m.syncing) return <SyncProgress syncing={m.syncing} />;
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
