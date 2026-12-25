"use client";
// Settings → Kalender & Issues → "Verbundene Kalender" (components/
// calendar-connections.tsx), the device calendars in it: the calendars of
// the person's phones and Macs that the apps bring into Flowplan
// (lib/device-calendars.ts) – which device, which calendar, the last sync
// how many events and its colour in Flowplan (the device's until another one
// is chosen, #1737). Connecting happens in the apps; here only "Trennen"
// (the database stays, as a normal one) and opening the database.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowCounterClockwise, ArrowSquareOut, DeviceMobile, Laptop, LinkBreak } from "@phosphor-icons/react";
import { pageLocationHash } from "@/lib/page-location";
import { CalendarListRow, RowMenu, useSynced } from "./calendar-connections";
import { useT } from "./i18n";
import { confirmDanger } from "./confirm-dialog";
import { api } from "./ui";
import { shownCalendarColor } from "@/lib/calendar-color";
import { CALENDAR_CHANGED_EVENT } from "./calendar-wizard-event";

type Link = {
  deviceId: string;
  deviceName: string;
  platform: string;
  calendarId: string;
  title: string;
  account: string | null;
  color?: string | null;
  customColor?: string | null;
  databaseId: string;
  databaseTitle: string;
  lastSync: number | null;
  count: number;
};
const platformName = (platform: string) => (platform === "ios" ? "iPhone / iPad" : platform === "android" ? "Android" : platform === "macos" ? "Mac" : platform);

// The colour of a calendar: the picker reports every step of a drag, so the
// choice is kept once it rests or the field is left.
function ColorField({ label, value, onChoose }: { label: string; value: string; onChoose: (color: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef(0);
  const save = () => {
    window.clearTimeout(timer.current);
    if (draft && draft !== value) void onChoose(draft).then((ok) => !ok && setDraft(null));
  };
  const saveLatest = useRef(save);
  saveLatest.current = save;
  useEffect(() => {
    if (!draft) return;
    timer.current = window.setTimeout(() => saveLatest.current(), 600);
    return () => window.clearTimeout(timer.current);
  }, [draft]);
  // Saved: the calendar's colour again (a newer pick stays).
  useEffect(() => setDraft((d) => (d === value ? null : d)), [value]);
  return <input type="color" className="calendar-list-color" aria-label={label} title={label} value={draft ?? value} onChange={(e) => setDraft(e.target.value)} onBlur={save} />;
}

export type DeviceCalendars = { links: Link[] | null; load: () => Promise<void> };
export function useDeviceCalendars(): DeviceCalendars {
  const [links, setLinks] = useState<Link[] | null>(null);
  const load = useCallback(
    () =>
      api<Link[]>("/api/device-calendars")
        .then(setLinks)
        .catch(() => setLinks(null)),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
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
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const paint = async (link: Link, color: string | null) => {
    try {
      await api("/api/device-calendars/color", { deviceId: link.deviceId, calendarId: link.calendarId, color });
      await load();
      // The sidebar's agenda takes the colour at once.
      window.dispatchEvent(new Event(CALENDAR_CHANGED_EVENT));
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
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
              <>
                <ColorField
                  label={t(`Farbe von ${name}`, `Colour of ${name}`)}
                  value={shownCalendarColor({ color: link.color, custom_color: link.customColor }) ?? "#868e96"}
                  onChoose={(color) => paint(link, color)}
                />
                <RowMenu
                  label={t(`Aktionen für ${name}`, `Actions for ${name}`)}
                  disabled={busy}
                  items={[
                    { icon: <ArrowSquareOut size={16} />, label: t("Datenbank öffnen", "Open database"), run: () => location.assign(`/${pageLocationHash({ pageId: link.databaseId })}`) },
                    ...(link.customColor ? [{ icon: <ArrowCounterClockwise size={16} />, label: t("Farbe des Geräts verwenden", "Use the device's colour"), run: () => void paint(link, null) }] : []),
                    "separator",
                    { icon: <LinkBreak size={16} />, label: t("Trennen", "Disconnect"), danger: true, run: () => void disconnect(link) },
                  ]}
                />
              </>
            }
          />
        );
      })}
    </ul>
  );
}
