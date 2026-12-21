"use client";
// Settings → Kalender & Issues → "Verbundene Kalender" (modules/calendar/ui/
// calendar-connections.tsx), the device calendars in it: the calendars of
// the person's phones and Macs that the apps bring into Flowplan
// (modules/calendar/device-calendars.ts) – which device, which calendar, the last sync
// and how many events. Connecting happens in the apps; here only "Trennen"
// (the database stays, as a normal one) and opening the database.
import { useCallback, useState } from "react";
import { ArrowSquareOut, DeviceMobile, Laptop, LinkBreak } from "@phosphor-icons/react";
import { pageLocationHash } from "@/modules/ui/page-location";
import { CalendarListRow, RowMenu, useSynced } from "./calendar-list";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { api, reportError } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { errorMessage } from "@/modules/platform/error-message";

type Link = {
  deviceId: string;
  deviceName: string;
  platform: string;
  calendarId: string;
  title: string;
  account: string | null;
  databaseId: string;
  databaseTitle: string;
  lastSync: number | null;
  count: number;
};
const platformName = (platform: string) => (platform === "ios" ? "iPhone / iPad" : platform === "android" ? "Android" : platform === "macos" ? "Mac" : platform);

export type DeviceCalendars = { links: Link[] | null; load: () => Promise<void> };
export function useDeviceCalendars(): DeviceCalendars {
  const [links, setLinks] = useState<Link[] | null>(null);
  const load = useCallback(async () => {
    try {
      setLinks(await api<Link[]>("/api/device-calendars"));
    } catch {
      setLinks(null);
    }
  }, []);
  useAbortableTask(load, { onError: reportError });
  return { links, load };
}

export function DeviceCalendarRows({ devices, onError }: { devices: DeviceCalendars; onError: (message: string) => void }) {
  const t = useT();
  const synced = useSynced();
  const [busy, setBusy] = useState(false);
  const { links, load } = devices;
  if (!links?.length) return null;
  const disconnect = async (link: Link) => {
    if (
      !(await confirmDanger(
        t(`„${link.title}“ trennen? Die Datenbank bleibt als normale Datenbank, die App übernimmt keine Termine mehr hinein.`, `Disconnect “${link.title}”? The database stays as a normal database; the app no longer brings events into it.`),
        t("Trennen", "Disconnect"),
      ))
    )
      return;
    setBusy(true);
    try {
      await api("/api/device-calendars/unlink", { deviceId: link.deviceId, calendarId: link.calendarId });
      await load();
    } catch (e) {
      onError(errorMessage(e) ?? "");
    } finally {
      setBusy(false);
    }
  };
  return (
    <ul className="calendar-list" id="device-calendars" aria-label={t("Gerätekalender", "Device calendars")}>
      {links.map((link) => {
        const name = link.title || t("Kalender", "Calendar");
        return (
          <CalendarListRow
            key={`${link.deviceId}:${link.calendarId}`}
            icon={link.platform === "macos" ? <Laptop size={18} /> : <DeviceMobile size={18} />}
            name={name}
            source={[link.deviceName || platformName(link.platform), link.account].filter(Boolean).join(" · ")}
            status={`${synced(link.lastSync)} · ${link.count === 1 ? t("1 Termin", "1 event") : t(`${link.count} Termine`, `${link.count} events`)} · ${link.databaseTitle}`}
            menu={
              <RowMenu
                label={t(`Aktionen für ${name}`, `Actions for ${name}`)}
                disabled={busy}
                items={[
                  { icon: <ArrowSquareOut size={16} />, label: t("Datenbank öffnen", "Open database"), run: () => location.assign(`/${pageLocationHash({ pageId: link.databaseId })}`) },
                  "separator",
                  { icon: <LinkBreak size={16} />, label: t("Trennen", "Disconnect"), danger: true, run: () => { disconnect(link).catch(reportError); } },
                ]}
              />
            }
          />
        );
      })}
    </ul>
  );
}
