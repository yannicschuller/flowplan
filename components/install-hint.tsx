"use client";
// "App installieren" (#1374, lib/install-hint.ts): a small card at the
// bottom of the sidebar in the browser, leading to the apps in Settings →
// Offline & Geräte. Never inside the desktop app or the phone apps (found
// out after hydration, so the server's render has no card). × closes it for
// this visit; after three closes, or once switched off in the settings, it
// stays away.
import { useEffect, useState } from "react";
import { DownloadSimple, X } from "@phosphor-icons/react";
import { showInstallHint, type InstallHintStep } from "@/lib/install-hint";
import { inDesktopApp, nativeApp } from "@/lib/native-app";
import { settingsHash } from "@/lib/settings-sections";
import { useT } from "./i18n";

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
  const [inApp, setInApp] = useState(true);
  const [closed, setClosed] = useState(false);
  useEffect(() => setInApp(!!nativeApp() || inDesktopApp() || "FlowplanApp" in window), []);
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
