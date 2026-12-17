"use client";
// Settings → Offline & Geräte: the desktop app's own settings (inside the
// app only), the offline copy on this device and how offline changes are
// merged.
import { GearSix } from "@phosphor-icons/react";
import { openDesktopSettings, useDesktopSettings } from "@/modules/ui/desktop-settings";
import { desktopOnMac } from "@/modules/ui/native-app";
import { OfflineSettings } from "@/modules/offline/ui/offline-settings";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { useUserSettings } from "../user-context";

export default function DevicesSection() {
  const { boot } = useUserSettings();
  return (
    <>
      <DesktopAppCard />
      <OfflineSettings userId={boot.user.id} workspaceId={boot.workspace.id} workspaceName={boot.workspace.name} spaces={boot.spaces} pages={boot.pages} />
    </>
  );
}

// "Desktop-App" (flowplan#1191): the app's own settings – the instance
// rail, the tray icon, launch at login, quick capture – are in its settings
// window, not here; on Windows and Linux its menu bar only shows with Alt.
// Only inside a desktop app that can open them (modules/ui/desktop-settings.ts).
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
