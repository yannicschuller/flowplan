"use client";
// Settings → Kalender & Issues → "Kalender verbinden": the person's Google,
// Microsoft 365 and CalDAV accounts for the two-way calendar sync
// (lib/calendar-sync.ts) and the database views synced with them. CalDAV
// connects with server address, username and app password (no sign-in page).
// A new connection is made in "Kalender verbinden" (components/calendar-wizard.tsx).
import { clockOptions } from "@/lib/clock";
import { useCallback, useEffect, useState } from "react";
import { CalendarBlank, CalendarCheck } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { serverMessage } from "@/lib/server-message";
import { CONTROL, EmptyState, SettingGroup, SettingRow, StatusBadge } from "./settings-ui";
import { useT } from "./i18n";
import { confirmDanger } from "./confirm-dialog";
import { api } from "./ui";
import { CALENDAR_CHANGED_EVENT, connectCalendar } from "./calendar-wizard-event";
import { mappingState, unsyncedCount, type CalendarSyncMapping, type CalendarSyncStatus } from "@/lib/calendar-sync-view";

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
export function CalendarConnections({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () =>
      api<CalendarSyncStatus>("/api/calendar-sync/status")
        .then(setStatus)
        .catch(() => setStatus(null)),
    [],
  );
  useEffect(() => {
    void load();
    // "Kalender verbinden" (components/calendar-wizard.tsx) closed: connections may have changed.
    const again = () => void load();
    window.addEventListener(CALENDAR_CHANGED_EVENT, again);
    return () => window.removeEventListener(CALENDAR_CHANGED_EVENT, again);
  }, [load]);
  if (!status) return null;
  const configured = status.providers.filter((p) => p.configured);
  const act = async (body: Record<string, unknown>, path = "/api/command") => {
    setBusy(true);
    try {
      await api(path, body);
      await load();
    } catch (e) {
      onError((e as Error).message);
      await load();
    } finally {
      setBusy(false);
    }
  };
  const run = (body: { id: string }) => act(body, "/api/calendar-sync/run");
  return (
    <SettingGroup
      id="calendar"
      title={t("Kalender verbinden", "Connect calendar")}
      description={t(
        "Synchronisiere Datenbankansichten in beide Richtungen mit Google Kalender, Outlook oder einem CalDAV-Server (Nextcloud, iCloud, Fastmail, mailbox.org …). Welche Ansicht zu welchem Kalender gehört, legst du in der Datenbank unter „Kalender-Sync“ fest.",
        "Sync database views both ways with Google Calendar, Outlook or a CalDAV server (Nextcloud, iCloud, Fastmail, mailbox.org …). Which view belongs to which calendar is set in the database under “Calendar sync”.",
      )}
    >
      {!configured.length && !status.connections.length && (
        <div className="setting-row wide">
          <EmptyState icon={<CalendarBlank size={20} />} title={t("Kein Kalenderanbieter eingerichtet", "No calendar provider set up")}>
            {t(
              "Die Administration richtet Google oder Microsoft ein (GOOGLE_CALENDAR_CLIENT_ID oder MS_CALENDAR_CLIENT_ID).",
              "The administrators set up Google or Microsoft (GOOGLE_CALENDAR_CLIENT_ID or MS_CALENDAR_CLIENT_ID).",
            )}
          </EmptyState>
        </div>
      )}
      {status.connections.map((c) => {
        const mappings = status.mappings.filter((m) => m.connectionId === c.id);
        const failing = !!c.lastError || mappings.some((m) => mappingState(m) !== "ok");
        return (
          <SettingRow
            key={c.id}
            label={`${providerName(c.provider)}${c.account ? ` · ${c.account}` : ""}`}
            description={
              <>
                {mappings.length === 0 && t("Noch keine Ansicht verbunden.", "No view connected yet.")}
                {mappings.map((m) => (
                  <span key={m.id} className="calendar-sync-mapping">
                    {m.pageTitle}
                    {m.viewName && ` · ${m.viewName}`} → {m.calendarName || m.calendarId} · {t("zuletzt", "last")} {syncedAt(m.lastSyncAt)}{" "}
                    <MappingStatus mapping={m} />
                    {/* Here too, for a database that is gone, locked or no longer editable (#964). */}
                    <span className="calendar-sync-mapping-actions">
                      {mappingState(m) !== "paused" && (
                        <button type="button" className="text-button" disabled={busy} onClick={() => void run({ id: m.id })}>
                          {t("Jetzt synchronisieren", "Sync now")}
                        </button>
                      )}
                      <button type="button" className="text-button" disabled={busy} onClick={() => void act({ action: "calendarSync.unmap", id: m.id })}>
                        {t("Synchronisierung beenden", "Stop syncing")}
                      </button>
                    </span>
                  </span>
                ))}
                {c.lastError && <span className="error calendar-sync-error">{serverMessage(c.lastError)}</span>}
              </>
            }
          >
            <StatusBadge tone={failing ? "error" : "ok"}>{failing ? t("Fehler", "Error") : t("Verbunden", "Connected")}</StatusBadge>
            <button
              type="button"
              className="button"
              onClick={async () => {
                if (await confirmDanger(t("Verbindung trennen? Die Synchronisierung aller verbundenen Ansichten endet.", "Disconnect? The sync of all connected views ends."), t("Trennen", "Disconnect")))
                  void act({ action: "calendarSync.disconnect", connectionId: c.id });
              }}
            >
              {t("Trennen", "Disconnect")}
            </button>
          </SettingRow>
        );
      })}
      <SettingRow
        label={t("Neuer Kalender", "New calendar")}
        description={
          configured.length
            ? t(
                "Ein iCal-Link für die Tagesleiste eines Journals, ein CalDAV-Konto oder Google bzw. Microsoft – Schritt für Schritt, mit Verbindungstest.",
                "An iCal link for a journal's day bar, a CalDAV account or Google or Microsoft – step by step, with a connection test.",
              )
            : t("Ein iCal-Link für die Tagesleiste eines Journals – Schritt für Schritt, mit Verbindungstest.", "An iCal link for a journal's day bar – step by step, with a connection test.")
        }
      >
        <button type="button" className="button" aria-haspopup="dialog" onClick={() => connectCalendar()}>
          <CalendarCheck size={16} aria-hidden="true" /> {t("Kalender verbinden", "Connect a calendar")}
        </button>
      </SettingRow>
    </SettingGroup>
  );
}
