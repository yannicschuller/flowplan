"use client";
// Settings → Kalender & Issues → "Verbundene Kalender": one list of every
// calendar the person connected – their iCal links
// (components/ical-calendars-settings.tsx, #1924), the Google, Microsoft 365 and CalDAV
// accounts of the two-way sync (lib/calendar-sync.ts) with the database
// views synced with them, and the device calendars the apps bring in
// (components/device-calendars-settings.tsx). Each row: its kind, name,
// account, where it stands, and a ⋯ menu with its actions. CalDAV connects
// with server address, username and app password (no sign-in page); a new
// connection is made in "Kalender verbinden" (components/calendar-wizard.tsx).
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowsClockwise, CalendarBlank, CalendarCheck, CloudSlash, DotsThree, GoogleLogo, LinkBreak, MicrosoftOutlookLogo, Plugs, StopCircle } from "@phosphor-icons/react";
import { docsLanguage } from "@/lib/i18n";
import { serverMessage } from "@/lib/server-message";
import { EmptyState, SettingGroup } from "./settings-ui";
import { useLocale, useT } from "./i18n";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { ago } from "./settings/admin/monitoring-format";
import { DeviceCalendarRows, useDeviceCalendars } from "./device-calendars-settings";
import { IcalCalendarRows } from "./ical-calendars-settings";
import { confirmAsk, confirmDanger } from "./confirm-dialog";
import { LoadFailed } from "./load-state";
import { api } from "./ui";
import { useLoad } from "./use-load";
import { CALENDAR_CHANGED_EVENT, connectCalendar } from "./calendar-wizard-event";
import { mappingState, unsyncedCount, type CalendarSyncMapping, type CalendarSyncStatus } from "@/lib/calendar-sync-view";

export type { CalendarSyncStatus } from "@/lib/calendar-sync-view";

import { MappingStatus, providerName, syncedAt, useSyncFollow, type SyncBefore } from "./calendar-sync-status";

// A docs page in the reader's language (docs.flowplan.org), with the
// heading's anchor in German or English.
export function useDocsLink() {
  const lang = docsLanguage(useLocale());
  return (page: string, anchorDe: string, anchorEn: string) => `https://docs.flowplan.org/${lang}/${page}#${lang === "de" ? anchorDe : anchorEn}`;
}

// "synchronisiert vor 5 Min." – or that it never ran yet.
export function useSynced() {
  const t = useT();
  return (ms: number | null) => (ms ? `${t("synchronisiert", "synced")} ${ago(ms, t)}` : t("noch nicht synchronisiert", "not synced yet"));
}

// The ⋯ of a row: its actions as a menu below the button.
export function RowMenu({ label, items, disabled }: { label: string; items: ContextMenuItem[]; disabled?: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        className="icon-button calendar-list-menu"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        disabled={disabled}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.right - 240, y: r.bottom + 4 });
        }}
      >
        <DotsThree size={18} weight="bold" />
      </button>
      {at && <ContextMenu x={at.x} y={at.y} label={label} items={items} onClose={() => setAt(null)} />}
    </>
  );
}

// One calendar of the list: its kind's icon, name, account or source, where
// it stands, what else belongs to it (the synced views) and its ⋯ menu.
export function CalendarListRow({
  icon,
  name,
  source,
  status,
  error,
  menu,
  children,
}: {
  icon: ReactNode;
  name: string;
  source?: ReactNode;
  status?: ReactNode;
  error?: boolean;
  menu: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className={`calendar-list-row${error ? " failing" : ""}`}>
      <span className="calendar-list-icon" aria-hidden>
        {icon}
      </span>
      <div className="calendar-list-text">
        <span className="calendar-list-name">{name}</span>
        {source && <small className="calendar-list-source">{source}</small>}
        {status && <small className={`calendar-list-status${error ? " error-text" : ""}`}>{status}</small>}
        {children}
      </div>
      {menu}
    </li>
  );
}

const providerIcon = (provider: string) =>
  provider === "google" ? <GoogleLogo size={18} /> : provider === "microsoft" ? <MicrosoftOutlookLogo size={18} /> : <CalendarBlank size={18} />;

export function CalendarConnections({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  const docs = useDocsLink();
  const synced = useSynced();
  // What the last request got (null: nothing), for the sync that is followed.
  const last = useRef<CalendarSyncStatus | null>(null);
  const { data: status, error, reload } = useLoad(async () => {
    last.current = null;
    return (last.current = await api<CalendarSyncStatus>("/api/calendar-sync/status"));
  });
  const load = useCallback(async () => {
    await reload();
    return last.current;
  }, [reload]);
  const [busy, setBusy] = useState(false);
  const devices = useDeviceCalendars();
  const follow = useSyncFollow(status, load);
  useEffect(() => {
    // "Kalender verbinden" (components/calendar-wizard.tsx) closed: connections may have changed.
    const again = () => void load();
    window.addEventListener(CALENDAR_CHANGED_EVENT, again);
    return () => window.removeEventListener(CALENDAR_CHANGED_EVENT, again);
  }, [load]);
  if (!status)
    return error === null ? null : (
      <SettingGroup id="calendar" title={t("Verbundene Kalender", "Connected calendars")}>
        <div className="setting-row wide">
          <LoadFailed error={error} onRetry={() => void load()} size="sm" />
        </div>
      </SettingGroup>
    );
  const configured = status.providers.filter((p) => p.configured);
  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await api("/api/command", body);
      await load();
    } catch (e) {
      onError((e as Error).message);
      await load();
    } finally {
      setBusy(false);
    }
  };
  // The sync runs on the server; the list shows how far it is.
  const run = async (body: { id: string }) => {
    try {
      const end = await follow(body.id, await api<SyncBefore>("/api/calendar-sync/run", body));
      if (end?.end === "failed" && end.error) onError(serverMessage(end.error));
    } catch (e) {
      onError((e as Error).message);
      await load();
    }
  };
  const empty = !status.connections.length && !status.subscriptions?.length && !devices.links?.length;
  return (
    <SettingGroup
      id="calendar"
      title={t("Verbundene Kalender", "Connected calendars")}
      description={
        <>
          {t(
            "Google, Outlook und CalDAV gleichen Datenbankansichten in beide Richtungen ab; iCal-Links liest Flowplan nur, und Gerätekalender bringt die App.",
            "Google, Outlook and CalDAV sync database views both ways; iCal links are read only, and device calendars come from the app.",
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
        <div className="setting-row wide calendar-list-wrap">
          {!!status.connections.length && <ul className="calendar-list" aria-label={t("Verbundene Kalender", "Connected calendars")}>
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
                      ? [{ icon: <ArrowsClockwise size={16} />, label: mappings.length > 1 ? `${t("Jetzt synchronisieren", "Sync now")}: ${view}` : t("Jetzt synchronisieren", "Sync now"), disabled: !!m.syncing, run: () => void run({ id: m.id }) }]
                      : []),
                    { icon: <StopCircle size={16} />, label: mappings.length > 1 ? `${t("Synchronisierung beenden", "Stop syncing")}: ${view}` : t("Synchronisierung beenden", "Stop syncing"), run: async () => void ((await confirmAsk(t("Synchronisierung beenden? Ansicht und Kalender gleichen sich nicht mehr ab; was schon da ist, bleibt auf beiden Seiten.", "Stop syncing? The view and the calendar are no longer kept in step; what is already there stays on both sides."), t("Synchronisierung beenden", "Stop syncing"))) && act({ action: "calendarSync.unmap", id: m.id })) },
                  ];
                }),
                ...(mappings.length ? ["separator" as const] : []),
                {
                  icon: <LinkBreak size={16} />,
                  label: t("Trennen", "Disconnect"),
                  danger: true,
                  run: async () => {
                    if (await confirmDanger(t("Verbindung trennen? Die Synchronisierung aller verbundenen Ansichten endet, und deine Buchungsseite kennt diese Kalender nicht mehr.", "Disconnect? The sync of all connected views ends, and your booking page no longer knows these calendars."), t("Trennen", "Disconnect")))
                      void act({ action: "calendarSync.disconnect", connectionId: c.id });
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
                    <ul className="calendar-list-views">
                      {mappings.map((m) => (
                        <li key={m.id} className="calendar-sync-mapping">
                          <Plugs size={12} aria-hidden /> {m.pageTitle}
                          {m.viewName && ` · ${m.viewName}`} → {m.calendarName || m.calendarId}
                          {mappingState(m) === "ok" && !m.syncing && !unsyncedCount(m) && <span className="muted"> · {syncedAt(m.lastSyncAt)}</span>}
                          <MappingStatus mapping={m} />
                        </li>
                      ))}
                    </ul>
                  )}
                </CalendarListRow>
              );
            })}
          </ul>}
          <IcalCalendarRows subscriptions={status.subscriptions ?? []} load={load} onError={onError} />
          <DeviceCalendarRows devices={devices} onError={onError} />
        </div>
      )}
      {!configured.length && !status.connections.length && (
        <p className="calendar-list-note muted small">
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
