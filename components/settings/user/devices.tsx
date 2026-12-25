"use client";
// Settings → Offline & Geräte: the desktop app's own settings (inside the
// app only), the offline copy on this device and how offline changes are
// merged; and the displays the person paired (#1516, displays.tsx).
import dynamic from "next/dynamic";
import { useState } from "react";
import { GearSix } from "@phosphor-icons/react";
import { INSTALL_HINT_LIMIT, installHintCount, installHintOn, type InstallHintStep } from "@/lib/install-hint";
import { openDesktopSettings, useDesktopSettings } from "@/lib/desktop-settings";
import { openMobileSettings, useMobileSettings } from "@/lib/native-app";
import { desktopOnMac } from "@/lib/native-app";
import { OfflineSettings } from "../../offline-settings";
import { SettingGroup, SettingRow, SwitchRow } from "../../settings-ui";
import { useT } from "../../i18n";
import { loadView } from "../../view-fallback";
import { useUserSettings } from "../user-context";

const OwnDisplays = dynamic(() => loadView(() => import("./displays")), { ssr: false });

export default function DevicesSection() {
  const { boot } = useUserSettings();
  return (
    <>
      <MobileAppCard />
      <DesktopAppCard />
      <OfflineSettings userId={boot.user.id} workspaceId={boot.workspace.id} spaces={boot.spaces} pages={boot.pages} appsExtra={<InstallHintRow />} />
      <OwnDisplays />
    </>
  );
}

// "App installieren" in the sidebar (#1374, lib/install-hint.ts): on, or
// off for good (it also goes after three closes).
function InstallHintRow() {
  const t = useT();
  const { boot, mutate, onRefresh, onError } = useUserSettings();
  const [count, setCount] = useState(() => installHintCount(boot.installHint));
  const choose = (on: boolean) => {
    const step: InstallHintStep = on ? "show" : "never";
    const before = count;
    setCount(on ? 0 : INSTALL_HINT_LIMIT);
    void mutate({ action: "profile.installHint", installHint: step }).then(
      () => void onRefresh(),
      (e) => {
        setCount(before);
        onError((e as Error).message);
      },
    );
  };
  return (
    <SwitchRow
      anchor="install-hint"
      label={t("Hinweis „App installieren“ in der Seitenleiste", "“Install the app” hint in the sidebar")}
      description={t(
        "Eine kleine Karte unten in der Seitenleiste, nur im Browser. Nach dreimal Schließen kommt sie nicht wieder.",
        "A small card at the bottom of the sidebar, in the browser only. After closing it three times it does not come back.",
      )}
      checked={installHintOn(count)}
      onChange={choose}
    />
  );
}

// "App-Einstellungen" (#1756): what the iPhone and Android app keeps for
// itself. Only inside the app.
function MobileAppCard() {
  const t = useT();
  const available = useMobileSettings();
  if (!available) return null;
  return (
    <SettingGroup id="mobile-app" title={t("App auf diesem Gerät", "App on this device")}>
      <SettingRow
        label={t("App-Einstellungen", "App settings")}
        description={t("Profile, Gerätekalender, App-Sperre, Widgets und mehr – nur für dieses Gerät.", "Profiles, device calendars, app lock, widgets and more – for this device only.")}
      >
        <button type="button" className="button" onClick={() => openMobileSettings()}>
          <GearSix size={16} aria-hidden />
          {t("App-Einstellungen öffnen", "Open app settings")}
        </button>
      </SettingRow>
    </SettingGroup>
  );
}

// "Desktop-App" (flowplan#1191): the app's own settings – the instance
// rail, the tray icon, launch at login, quick capture – are in its settings
// window, not here; on Windows and Linux its menu bar only shows with Alt.
// Only inside a desktop app that can open them (lib/desktop-settings.ts).
function DesktopAppCard() {
  const t = useT();
  const available = useDesktopSettings();
  if (!available) return null;
  return (
    <SettingGroup
      id="desktop-app"
      title={t("Desktop-App", "Desktop app")}
      description={t(
        "Einstellungen, die nur für die App auf diesem Computer gelten: Leiste mit Instanzen, Symbol, Start beim Anmelden, Schnell erfassen, Updates und mehr.",
        "Settings for the app on this computer only: instance rail, icon, launch at login, quick capture, updates and more.",
      )}
    >
      <SettingRow
        label={t("Einstellungen der App", "App settings")}
        description={
          desktopOnMac()
            ? t("Auch über Flowplan → Einstellungen … in der Menüleiste.", "Also from Flowplan → Settings… in the menu bar.")
            : t(
                "Auch über Datei → Einstellungen … – die Menüleiste erscheint, wenn du Alt drückst.",
                "Also from File → Settings… – the menu bar shows when you press Alt.",
              )
        }
      >
        <button type="button" className="button" onClick={() => openDesktopSettings("general")}>
          <GearSix size={16} aria-hidden />
          {t("Desktop-Einstellungen öffnen", "Open desktop settings")}
        </button>
      </SettingRow>
    </SettingGroup>
  );
}
