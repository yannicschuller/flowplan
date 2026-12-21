"use client";
// "App installieren" (#1374, modules/shared/install-hint.ts): a small card at the
// bottom of the sidebar in the browser, leading to the apps in Settings →
// Offline & Geräte. Never inside the desktop app or the phone apps (found
// out after hydration, so the server's render has no card). × closes it for
// this visit; after three closes, or once switched off in the settings, it
// stays away.
import { useState, useSyncExternalStore } from "react";
import { DownloadSimple, X } from "@phosphor-icons/react";
import { showInstallHint, type InstallHintStep } from "@/modules/shared/install-hint";
import { inDesktopApp, nativeApp } from "@/modules/ui/native-app";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { useT } from "@/modules/i18n/ui/i18n";

const noSubscribe = () => () => {};

export function InstallHint({
  count,
  guest,
  demo,
  onStep,
}: {
  count: number | undefined;
  guest: boolean;
  demo: boolean;
  onStep: (step: InstallHintStep) => void;
}) {
  const t = useT();
  // Read in the browser only: the server and the first render count as the app.
  const inApp = useSyncExternalStore(noSubscribe, () => !!nativeApp() || inDesktopApp() || "FlowplanApp" in window, () => true);
  const [closed, setClosed] = useState(false);
  if (!showInstallHint({ count, inApp, guest, demo, closed })) return null;
  return (
    <div className="install-hint" role="complementary" aria-label={t("App installieren", "Install the app")}>
      <a className="install-hint-link" href={settingsHash({ area: "settings", section: "devices", anchor: "apps" })}>
        <DownloadSimple size={18} aria-hidden />
        <span>
          <strong>{t("App installieren", "Install the app")}</strong>
          <small>{t("Für Windows, macOS, Linux, Android und iPhone", "For Windows, macOS, Linux, Android and iPhone")}</small>
        </span>
      </a>
      <button
        type="button"
        className="icon-button install-hint-close"
        aria-label={t("Hinweis schließen", "Close hint")}
        title={t("Hinweis schließen", "Close hint")}
        onClick={() => {
          setClosed(true);
          onStep("dismiss");
        }}
      >
        <X size={14} />
      </button>
    </div>
  );
}
