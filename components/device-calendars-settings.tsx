"use client";
// Settings → Kalender & Issues → "Gerätekalender": the calendars of the
// person's phones and Macs that the apps bring into Flowplan
// (lib/device-calendars.ts) – which device, which calendar, the last sync
// and how many events. Connecting happens in the apps; here only
// "Trennen" (the database stays, as a normal one).
import { useCallback, useEffect, useState } from "react";
import { DeviceMobile } from "@phosphor-icons/react";
import { pageLocationHash } from "@/lib/page-location";
import { syncedAt } from "./calendar-connections";
import { EmptyState, SettingGroup, SettingRow } from "./settings-ui";
import { useT } from "./i18n";
import { confirmDanger } from "./confirm-dialog";
import { api } from "./ui";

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

export function DeviceCalendarsSettings({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  const [links, setLinks] = useState<Link[] | null>(null);
  const [busy, setBusy] = useState(false);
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
  if (!links) return null;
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
  return (
    <SettingGroup
      id="device-calendars"
      title={t("Gerätekalender", "Device calendars")}
      description={t(
        "Kalender von deinem iPhone, iPad, Android-Gerät oder Mac, die die Flowplan-App in eine Datenbank übernimmt – nur lesend. Verbunden wird in der App.",
        "Calendars on your iPhone, iPad, Android device or Mac that the Flowplan app brings into a database – read-only. You connect them in the app.",
      )}
    >
      {!links.length && (
        <div className="setting-row wide">
          <EmptyState icon={<DeviceMobile size={20} />} title={t("Noch kein Gerätekalender", "No device calendar yet")}>
            {t("In der App für iPhone, iPad und Android oder in der Mac-App unter „Gerätekalender“ einen Kalender auswählen.", "Pick a calendar under “Device calendars” in the app for iPhone, iPad and Android or in the Mac app.")}
          </EmptyState>
        </div>
      )}
      {links.map((link) => (
        <SettingRow
          key={`${link.deviceId}:${link.calendarId}`}
          label={`${link.title || t("Kalender", "Calendar")} · ${link.deviceName || platformName(link.platform)}`}
          description={
            <>
              <a href={`/${pageLocationHash({ pageId: link.databaseId })}`}>{link.databaseTitle}</a>
              {" · "}
              {link.count === 1 ? t("1 Termin", "1 event") : t(`${link.count} Termine`, `${link.count} events`)}
              {" · "}
              {t("zuletzt", "last")} {syncedAt(link.lastSync)}
            </>
          }
        >
          <button type="button" className="button" disabled={busy} onClick={() => void disconnect(link)}>
            {t("Trennen", "Disconnect")}
          </button>
        </SettingRow>
      ))}
    </SettingGroup>
  );
}
