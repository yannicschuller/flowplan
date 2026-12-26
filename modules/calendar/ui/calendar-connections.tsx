"use client";
// Settings → Kalender & Issues → "Verbundene Kalender": one list of every
// calendar the person connected – the Google, Microsoft 365 and CalDAV
// accounts of the two-way sync (modules/calendar/calendar-sync.ts) with the database
// views synced with them, and the device calendars the apps bring in
// (modules/calendar/ui/device-calendars-settings.tsx). Each row: its kind, name,
// account, where it stands, and a ⋯ menu with its actions. CalDAV connects
// with server address, username and app password (no sign-in page); a new
// connection is made in "Kalender verbinden" (modules/calendar/ui/calendar-wizard.tsx).
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { calendarError } from "./calendar-error";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useState } from "react";
import { ArrowsClockwise, CalendarBlank, CalendarCheck, CloudSlash, GoogleLogo, LinkBreak, MicrosoftOutlookLogo, Plugs, StopCircle } from "@phosphor-icons/react";
import { serverMessage } from "@/modules/i18n/server-message";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState } from "@/modules/ui/ui/form-primitives";
import { useT } from "@/modules/i18n/ui/i18n";
import type { ContextMenuItem } from "@/modules/ui/ui/context-menu-item";
import { DeviceCalendarRows, useDeviceCalendars } from "./device-calendars-settings";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { api } from "@/modules/ui/ui/ui";
import { CALENDAR_CHANGED_EVENT, connectCalendar } from "./calendar-wizard-event";
import { MappingStatus, syncedAt } from "./calendar-mapping-status";
import { mappingState, providerName, unsyncedCount, type CalendarSyncStatus } from "@/modules/calendar/calendar-sync-view";
import type { JsonValue } from "@/modules/shared/json-value";

export type { CalendarSyncStatus } from "@/modules/calendar/calendar-sync-view";
export { providerName } from "@/modules/calendar/calendar-sync-view";
export { MappingStatus, syncedAt } from "./calendar-mapping-status";
// Upstream keeps these here; in ./calendar-list.tsx so device-calendars-settings.tsx can use them without an import cycle.
export { CalendarListRow, RowMenu, useDocsLink, useSynced } from "./calendar-list";
import { CalendarListRow, RowMenu, useDocsLink, useSynced } from "./calendar-list";

const VIEWS = "calendar-list-views mt-1 mb-0 display-grid list-none gap-0.5 p-0 text-sm text-secondary-text";
const ADMIN_NOTE = "calendar-list-note muted small m-0 flex items-center gap-1.5 border-t border-t-border px-5.5 pt-2.5 pb-3.5";

const providerIcon = (provider: string) =>
  provider === "google" ? <GoogleLogo size={18} /> : provider === "microsoft" ? <MicrosoftOutlookLogo size={18} /> : <CalendarBlank size={18} />;

export function CalendarConnections({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  const docs = useDocsLink();
  const synced = useSynced();
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [acting, setActing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const busy = acting || refreshing;
  const devices = useDeviceCalendars();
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
  const empty = !status.connections.length && !devices.links?.length;
  return (
    <SettingGroup
      id="calendar"
      title={t("Verbundene Kalender", "Connected calendars")}
      description={
        <>
          {t(
            "Google, Outlook und CalDAV gleichen Datenbankansichten in beide Richtungen ab; Gerätekalender bringt die App.",
            "Google, Outlook and CalDAV sync database views both ways; device calendars come from the app.",
          )}{" "}
          <a href={docs("views", "kalender", "calendar")} target="_blank" rel="noopener noreferrer">
            {t("Mehr dazu", "Learn more")}
          </a>
        </>
      }
      actions={
        <button type="button" className="button primary" aria-haspopup="dialog" onClick={() => connectCalendar()}>
          <CalendarCheck size={16} aria-hidden="true" /> {t("Kalender verbinden", "Connect a calendar")}
        </button>
      }
    >
      {empty && (
        <div className="setting-row wide">
          <EmptyState icon={<CalendarBlank size={20} />} title={t("Noch kein Kalender verbunden", "No calendar connected yet")}>
            {configured.length
              ? t("Ein iCal-Link, ein CalDAV-Konto oder Google bzw. Microsoft – Schritt für Schritt, mit Verbindungstest.", "An iCal link, a CalDAV account or Google or Microsoft – step by step, with a connection test.")
              : t("Ein iCal-Link oder ein CalDAV-Konto – Schritt für Schritt, mit Verbindungstest.", "An iCal link or a CalDAV account – step by step, with a connection test.")}
          </EmptyState>
        </div>
      )}
      {!empty && (
        <div className="setting-row wide py-1">
          <ul className="calendar-list m-0 display-grid min-w-0 list-none p-0" aria-label={t("Verbundene Kalender", "Connected calendars")}>
            {status.connections.map((c) => {
              const mappings = status.mappings.filter((m) => m.connectionId === c.id);
              const failing = !!c.lastError || mappings.some((m) => mappingState(m) !== "ok");
              const last = Math.max(0, ...mappings.map((m) => m.lastSyncAt ?? 0)) || null;
              const name = providerName(c.provider);
              const items: ContextMenuItem[] = [
                ...mappings.flatMap((m): ContextMenuItem[] => {
                  const view = `${m.pageTitle}${m.viewName ? ` · ${m.viewName}` : ""}`;
                  return [
                    ...(mappingState(m) !== "paused"
                      ? [{ icon: <ArrowsClockwise size={16} />, label: mappings.length > 1 ? `${t("Jetzt synchronisieren", "Sync now")}: ${view}` : t("Jetzt synchronisieren", "Sync now"), run: async () => { await run({ id: m.id }); } }]
                      : []),
                    { icon: <StopCircle size={16} />, label: mappings.length > 1 ? `${t("Synchronisierung beenden", "Stop syncing")}: ${view}` : t("Synchronisierung beenden", "Stop syncing"), run: async () => { await act({ action: "calendarSync.unmap", id: m.id }); } },
                  ];
                }),
                ...(mappings.length ? ["separator" as const] : []),
                {
                  icon: <LinkBreak size={16} />,
                  label: t("Trennen", "Disconnect"),
                  danger: true,
                  run: async () => {
                    try {
                      if (await confirmDanger(t("Verbindung trennen? Die Synchronisierung aller verbundenen Ansichten endet, und deine Buchungsseite kennt diese Kalender nicht mehr.", "Disconnect? The sync of all connected views ends, and your booking page no longer knows these calendars."), t("Trennen", "Disconnect")))
                        await act({ action: "calendarSync.disconnect", connectionId: c.id });
                    } catch (e) {
                      onError(calendarError(e instanceof Error ? e : undefined));
                    }
                  },
                },
              ];
              return (
                <CalendarListRow
                  key={c.id}
                  icon={providerIcon(c.provider)}
                  name={name}
                  source={c.account || undefined}
                  error={failing}
                  status={
                    c.lastError
                      ? serverMessage(c.lastError)
                      : failing
                        ? t("Fehler beim Synchronisieren", "Sync failed")
                        : mappings.length
                          ? synced(last)
                          : c.sync === false
                            ? t("Verbunden für die Terminbuchung", "Connected for appointments")
                            : t("Verbunden, noch keine Ansicht", "Connected, no view yet")
                  }
                  menu={<RowMenu label={t(`Aktionen für ${name}`, `Actions for ${name}`)} items={items} disabled={busy} />}
                >
                  {!!mappings.length && (
                    <ul className={VIEWS}>
                      {mappings.map((m) => (
                        <li key={m.id} className="block">
                          <Plugs size={12} aria-hidden /> {m.pageTitle}
                          {m.viewName && ` · ${m.viewName}`} → {m.calendarName || m.calendarId}
                          {mappingState(m) === "ok" && !unsyncedCount(m) && <span className="muted"> · {syncedAt(m.lastSyncAt)}</span>}
                          <MappingStatus mapping={m} />
                        </li>
                      ))}
                    </ul>
                  )}
                </CalendarListRow>
              );
            })}
          </ul>
          <DeviceCalendarRows devices={devices} onError={onError} />
        </div>
      )}
      {!configured.length && !status.connections.length && (
        <p className={ADMIN_NOTE}>
          <CloudSlash size={14} aria-hidden />{" "}
          {t(
            "Google und Microsoft richtet die Administration ein (GOOGLE_CALENDAR_CLIENT_ID oder MS_CALENDAR_CLIENT_ID).",
            "The administrators set up Google and Microsoft (GOOGLE_CALENDAR_CLIENT_ID or MS_CALENDAR_CLIENT_ID).",
          )}
        </p>
      )}
    </SettingGroup>
  );
}
