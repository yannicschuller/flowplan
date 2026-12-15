"use client";
// Settings → Kalender & Issues → "Kalender verbinden": the person's Google,
// Microsoft 365 and CalDAV accounts for the two-way calendar sync
// (modules/calendar/calendar-sync.ts) and the database views synced with them. CalDAV
// connects with server address, username and app password (no sign-in page).
// A new connection is made in "Kalender verbinden" (modules/calendar/ui/calendar-wizard.tsx).
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { calendarError } from "./calendar-error";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useState } from "react";
import { CalendarBlank, CalendarCheck } from "@phosphor-icons/react";
import { serverMessage } from "@/modules/i18n/server-message";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, StatusBadge } from "@/modules/ui/ui/form-primitives";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { api } from "@/modules/ui/ui/ui";
import { CALENDAR_CHANGED_EVENT, connectCalendar } from "./calendar-wizard-event";
import { MappingStatus, syncedAt } from "./calendar-mapping-status";
import { mappingState, providerName, type CalendarSyncStatus } from "@/modules/calendar/calendar-sync-view";
import type { JsonValue } from "@/modules/shared/json-value";

export function CalendarConnections({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [acting, setActing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const busy = acting || refreshing;
  const [reload, setReload] = useState(0);
  const load = () => setReload((n) => n + 1);
  const readStatus = useCallback((signal: AbortSignal) => api<CalendarSyncStatus>("/api/calendar-sync/status", undefined, {}, signal), []);
  useAbortableTask(readStatus, {
    reload,
    onSuccess: (result) => {
      setStatus(result);
      setRefreshing(false);
    },
    onError: (e) => {
      setRefreshing(false);
      onError(calendarError(e));
    },
  });
  // "Kalender verbinden" (modules/calendar/ui/calendar-wizard.tsx) closed: connections may have changed.
  useWindowListener(CALENDAR_CHANGED_EVENT, load);
  if (!status) return null;
  const configured = status.providers.filter((p) => p.configured);
  const act = async (body: Record<string, JsonValue | undefined>, path = "/api/command") => {
    setActing(true);
    try {
      await api(path, body);
    } catch (e) {
      onError(calendarError(e instanceof Error ? e : undefined));
    }
    setActing(false);
    setRefreshing(true);
    load();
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
                  <span key={m.id} className="block">
                    {m.pageTitle}
                    {m.viewName && ` · ${m.viewName}`} → {m.calendarName || m.calendarId} · {t("zuletzt", "last")} {syncedAt(m.lastSyncAt)}{" "}
                    <MappingStatus mapping={m} />
                    {/* Here too, for a database that is gone, locked or no longer editable (#964). */}
                    <span className="flex flex-wrap gap-3">
                      {mappingState(m) !== "paused" && (
                        <button type="button" className="text-button" disabled={busy} onClick={() => run({ id: m.id })}>
                          {t("Jetzt synchronisieren", "Sync now")}
                        </button>
                      )}
                      <button type="button" className="text-button" disabled={busy} onClick={() => act({ action: "calendarSync.unmap", id: m.id })}>
                        {t("Synchronisierung beenden", "Stop syncing")}
                      </button>
                    </span>
                  </span>
                ))}
                {c.lastError && <span className="error mx-0 mt-1 mb-0 block wrap-anywhere px-2.5 py-2">{serverMessage(c.lastError)}</span>}
              </>
            }
          >
            <StatusBadge tone={failing ? "error" : "ok"}>{failing ? t("Fehler", "Error") : t("Verbunden", "Connected")}</StatusBadge>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={async () => {
                try {
                  if (await confirmDanger(t("Verbindung trennen? Die Synchronisierung aller verbundenen Ansichten endet.", "Disconnect? The sync of all connected views ends."), t("Trennen", "Disconnect")))
                    await act({ action: "calendarSync.disconnect", connectionId: c.id });
                } catch (e) {
                  onError(calendarError(e instanceof Error ? e : undefined));
                }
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
