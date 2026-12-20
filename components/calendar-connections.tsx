"use client";
// Settings → Kalender & Issues → "Verbundene Kalender": one list of every
// calendar the person connected – the Google, Microsoft 365 and CalDAV
// accounts of the two-way sync (lib/calendar-sync.ts) with the database
// views synced with them, and the device calendars the apps bring in
// (components/device-calendars-settings.tsx). Each row: its kind, name,
// account, where it stands, and a ⋯ menu with its actions. CalDAV connects
// with server address, username and app password (no sign-in page); a new
// connection is made in "Kalender verbinden" (components/calendar-wizard.tsx).
import { clockOptions } from "@/lib/clock";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowsClockwise, CalendarBlank, CalendarCheck, CloudSlash, DotsThree, GoogleLogo, LinkBreak, MicrosoftOutlookLogo, Plugs, StopCircle } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { docsLanguage } from "@/lib/i18n";
import { serverMessage } from "@/lib/server-message";
import { EmptyState, SettingGroup } from "./settings-ui";
import { useLocale, useT } from "./i18n";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { ago } from "./settings/admin/monitoring-format";
import { DeviceCalendarRows, useDeviceCalendars } from "./device-calendars-settings";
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
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const devices = useDeviceCalendars();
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
        <div className="setting-row wide calendar-list-wrap">
          <ul className="calendar-list" aria-label={t("Verbundene Kalender", "Connected calendars")}>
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
                      ? [{ icon: <ArrowsClockwise size={16} />, label: mappings.length > 1 ? `${t("Jetzt synchronisieren", "Sync now")}: ${view}` : t("Jetzt synchronisieren", "Sync now"), run: () => void run({ id: m.id }) }]
                      : []),
                    { icon: <StopCircle size={16} />, label: mappings.length > 1 ? `${t("Synchronisierung beenden", "Stop syncing")}: ${view}` : t("Synchronisierung beenden", "Stop syncing"), run: () => void act({ action: "calendarSync.unmap", id: m.id }) },
                  ];
                }),
                ...(mappings.length ? ["separator" as const] : []),
                {
                  icon: <LinkBreak size={16} />,
                  label: t("Trennen", "Disconnect"),
                  danger: true,
                  run: async () => {
                    if (await confirmDanger(t("Verbindung trennen? Die Synchronisierung aller verbundenen Ansichten endet.", "Disconnect? The sync of all connected views ends."), t("Trennen", "Disconnect")))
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
