"use client";
// On a phone or tablet in the browser, once per device after signing in: a
// hint that Flowplan is also an app (the App Store on iPhone and iPad, the APK
// on Android). Not inside the apps, and not while the introduction runs;
// not in the first session either: a new account has enough to look at, so the
// hint waits a day after the introduction. "Not now" and "Get the app" both end it. The links stay in Settings →
// Offline & devices → Apps.
import { useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import {
  ANDROID_APK_URL,
  DOWNLOAD_URL,
  APP_STORE_URL,
  phoneSystem,
  type PhoneSystem,
} from "@/modules/shared/app-links";
import { inDesktopApp, nativeApp } from "@/modules/ui/native-app";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";

const SEEN = "flowplan-app-promo";
const AFTER = "flowplan-app-promo-after";
const A_DAY = 24 * 60 * 60 * 1000;

export function AppPromo({ paused, firstSession = false }: { paused: boolean; firstSession?: boolean }) {
  const t = useT();
  const [system, setSystem] = useState<PhoneSystem | null>(null);
  // The day after the introduction is counted from the page's first look.
  const postponed = useRef(false);
  useSubscription(() => {
    if (firstSession && !postponed.current) {
      postponed.current = true;
      try {
        localStorage.setItem(AFTER, String(Date.now() + A_DAY));
      } catch {}
    }
    if (firstSession || paused || nativeApp() || inDesktopApp() || "FlowplanApp" in window)
      return () => {};
    const found = phoneSystem(navigator.userAgent, navigator.maxTouchPoints);
    if (!found) return () => {};
    try {
      if (localStorage.getItem(SEEN) || Number(localStorage.getItem(AFTER)) > Date.now()) return () => {};
    } catch {
      return () => {};
    }
    // A moment after the workspace is there, not over its first paint.
    const timer = window.setTimeout(() => setSystem(found), 1500);
    return () => window.clearTimeout(timer);
  }, [paused, firstSession]);
  const close = () => {
    try {
      localStorage.setItem(SEEN, String(Date.now()));
    } catch {}
    setSystem(null);
  };
  if (!system) return null;
  const ios = system === "ios";
  return (
    <Modal
      open
      sheet
      onClose={close}
      title={t("K-Note gibt es auch als App", "K-Note is an app, too")}
    >
      <p>
        {ios
          ? t(
              "Für iPhone und iPad gibt es K-Note als App – mit Widgets, Mitteilungen, Siri und Kurzbefehlen, Teilen aus jeder App und einer Offline-Kopie. Du bekommst sie im App Store.",
              "K-Note is an app for iPhone and iPad – with widgets, notifications, Siri and Shortcuts, sharing from any app and an offline copy. It is available on the App Store.",
            )
          : t(
              "Für Android gibt es K-Note als App – mit Widgets, Mitteilungen mit Knöpfen, Schnellerfassung als Kachel und Teilen aus jeder App. Du lädst sie direkt von flowplan.org, ohne Play Store; neue Versionen findet sie selbst.",
              "K-Note is an app for Android – with widgets, notifications with buttons, quick capture as a tile and sharing from any app. You get it straight from flowplan.org, without the Play Store; it finds new versions by itself.",
            )}
      </p>
      <p className="muted">
        {t(
          "In der App meldest du dich bei dieser Instanz an. ",
          "In the app you sign in to this instance. ",
        )}
        {!ios && (
          <>
            <a href={DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
              {t("So geht die Installation", "How to install it")}
            </a>
            {" · "}
          </>
        )}
        <a
          href={settingsHash({
            area: "settings",
            section: "devices",
            anchor: "apps",
          })}
          onClick={close}
        >
          {t("Später in den Einstellungen", "Later in the settings")}
        </a>
      </p>
      <div className="modal-actions">
        <button type="button" className="button" onClick={close}>
          {t("Nicht jetzt", "Not now")}
        </button>
        <a
          className="button primary"
          href={ios ? APP_STORE_URL : ANDROID_APK_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={close}
        >
          {ios
            ? t("Im App Store laden", "Download on the App Store")
            : t("App herunterladen", "Download the app")}
        </a>
      </div>
    </Modal>
  );
}
