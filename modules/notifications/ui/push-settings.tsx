"use client";
// Push on this device: Web Push in the browser, the Flowplan app's own push
// (flowplan-app) or the desktop app's system notifications (Electron has no
// Web Push). In the settings (`group`) a card of setting rows; in the
// introduction (modules/onboarding/ui/onboarding.tsx) the plain section.
import { useT } from "@/modules/i18n/ui/i18n";
import { useCallback, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useQuerySession } from "@/modules/ui/ui/query-boundary";
import { api, friendlyError } from "@/modules/ui/ui/ui";
import { desktopApp, inDesktopApp, nativeApp, useInFlowplanApp } from "@/modules/ui/native-app";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import PushTest, { PUSH_ACTIONS, type ThisBrowser } from "./push-test";
import DesktopNotificationTest from "./desktop-notification-test";
import { cn } from "@/modules/ui/cn";
export default function PushSettings({ group = false }: { group?: boolean }) {
  const t = useT();
  // Inside the apps Safari's way to the Home Screen does not apply.
  const inApp = useInFlowplanApp();
  // In the Flowplan app the app delivers push itself (flowplan-app).
  const [app, setApp] = useState<Awaited<ReturnType<typeof nativeApp>>>(undefined);
  // In the desktop app the app shows system notifications itself: Electron
  // has no Web Push. "old" is a desktop app from before it could.
  const [desktop, setDesktop] = useState<Awaited<ReturnType<typeof desktopApp>> | "old">(undefined);
  const [desktopOn, setDesktopOn] = useState(false);
  const [registration, setRegistration] =
    useState<ServiceWorkerRegistration | null>(null);
  const [key, setKey] = useState(""),
    [subscribed, setSubscribed] = useState(false),
    [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(""),
    [supported, setSupported] = useState(true),
    [installRequired, setInstallRequired] = useState(false),
    [ios, setIos] = useState(false);
  const [reload, setReload] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState("");
  const session = useQuerySession();
  const mountedRef = useLiveRef(true);
  const active = () => mountedRef.current && !session?.signal.aborted;
  const changing = useRef(false);
  const load = useCallback(async (signal: AbortSignal) => {
    const ios =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      ("standalone" in navigator && !!navigator.standalone);
    const device = { ios, installRequired: ios && !standalone };
    const desktop = desktopApp();
    if (desktop?.notifications) return { ...device, desktop, on: await desktop.notifications.enabled() };
    if (inDesktopApp()) return { ...device, old: true };
    const app = nativeApp();
    if (app) {
      const config = await api<{ subscribed: boolean }>("/api/push", undefined, {}, signal);
      return { ...device, app, subscribed: config.subscribed };
    }
    if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
      return { ...device, unsupported: true };
    const [reg, config] = await Promise.all([
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(() => navigator.serviceWorker.ready),
      api<{ publicKey: string; subscribed: boolean }>("/api/push", undefined, {}, signal),
    ]);
    const subscribed = config.subscribed && !!(await reg.pushManager.getSubscription());
    return { ...device, reg, key: config.publicKey, subscribed };
  }, []);
  useAbortableTask(load, {
    reload,
    onSuccess(device) {
      setIos(device.ios);
      setInstallRequired(device.installRequired);
      if ("desktop" in device) {
        setDesktop(device.desktop);
        setDesktopOn(device.on);
      } else if ("old" in device) setDesktop("old");
      else if ("unsupported" in device) setSupported(false);
      else {
        if ("app" in device) setApp(device.app);
        setSubscribed(device.subscribed);
        if ("reg" in device) {
          setRegistration(device.reg);
          setKey(device.key);
        }
      }
      setReady(true);
    },
    onError() { setLoadFailed(true); },
  });
  const change = async (action: () => Promise<void>) => {
    if (changing.current || !active()) return;
    changing.current = true;
    setBusy(true);
    setMessage("");
    setFailure("");
    try {
      await action();
    } catch {
      if (active()) setFailure(friendlyError(null));
    }
    changing.current = false;
    setBusy(false);
  };
  const toggleDesktop = () => change(async () => {
    if (desktop && desktop !== "old" && desktop.notifications)
      setDesktopOn(await desktop.notifications.setEnabled(!desktopOn));
  });
  const enable = () => change(async () => {
    if (!registration || !key) return;
    // Permission is requested directly from this user gesture, never on page load.
    const permission = await Notification.requestPermission();
    if (!active()) return;
    if (permission !== "granted") {
      setFailure(
        t("Benachrichtigungen wurden nicht erlaubt. Du kannst die Berechtigung in den Geräte- oder Browsereinstellungen ändern.", "Notifications were not allowed. You can change the permission in the device or browser settings."),
      );
      return;
    }
    const bytes = Uint8Array.from(
      atob(key.replaceAll("-", "+").replaceAll("_", "/")),
      (char) => char.charCodeAt(0),
    );
    const current = await registration.pushManager.getSubscription();
    if (!active()) return;
    const sub =
      current ||
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: bytes,
      }));
    if (!active()) return;
    await api("/api/push", {
      action: "subscribe",
      subscription: sub.toJSON(),
    });
    setSubscribed(true);
    setMessage(t("Push ist auf diesem Gerät aktiviert.", "Push is enabled on this device."));
  });
  const disable = () => change(async () => {
    const sub = await registration?.pushManager.getSubscription();
    if (!active()) return;
    if (sub) {
      await api("/api/push", {
        action: "unsubscribe",
        endpoint: sub.endpoint,
      });
      if (!active()) return;
      setSubscribed(false);
      await sub.unsubscribe();
    }
    setSubscribed(false);
    setMessage(t("Push ist auf diesem Gerät deaktiviert.", "Push is disabled on this device."));
  });
  if (loadFailed) return (
    <p role="alert">
      {t("Konnte nicht geladen werden. Bitte noch einmal versuchen.", "Could not load. Please try again.")}{" "}
      <button type="button" className="button" onClick={() => { setLoadFailed(false); setReload((n) => n + 1); }}>
        {t("Erneut versuchen", "Try again")}
      </button>
    </p>
  );
  if (!ready) return <p role="status">{t("Wird geladen …", "Loading …")}</p>;
  // What the test can tell about this browser beyond the server's list.
  const thisBrowser: ThisBrowser =
    desktop || app || installRequired || !supported
      ? null
      : subscribed
        ? "subscribed"
        : globalThis.Notification?.permission === "denied"
          ? "denied"
          : "off";
  const iosHint = t(
    "Auf iPhone und iPad: K-Note in Safari über das Teilen-Menü zum Home-Bildschirm hinzufügen, von dort öffnen und Benachrichtigungen aktivieren. Benötigt iOS/iPadOS 16.4 oder neuer und HTTPS.",
    "On iPhone and iPad: add K-Note to the Home Screen in Safari via the share menu, open it from there and enable notifications. Requires iOS/iPadOS 16.4 or newer and HTTPS.",
  );
  // The introduction: the button of this device (the app's settings, or
  // switching Web Push) and the test in one row (PUSH_ACTIONS).
  const testShown = !desktop && subscribed;
  const primaryButton = app ? (
    app.openSettings && (
      <button className="button primary" onClick={() => app.openSettings?.()}>
        {t("App-Einstellungen öffnen", "Open app settings")}
      </button>
    )
  ) : !desktop && !installRequired && supported ? (
    <button className={`button${subscribed ? "" : " primary"}`} disabled={busy || !registration || !key} onClick={subscribed ? disable : enable}>
      {subscribed ? t("Push deaktivieren", "Disable push") : t("Push aktivieren", "Enable push")}
    </button>
  ) : null;
  const primary = primaryButton ? <div className={cn(PUSH_ACTIONS, "my-3 mx-0")}>{primaryButton}</div> : null;
  // The desktop app's own test (flowplan#1241): older apps have none.
  const desktopTest = desktop && desktop !== "old" ? desktop.notifications?.test : undefined;
  const desktopOs = desktop && desktop !== "old" ? desktop.os : undefined;
  if (group) {
    return (
      <SettingGroup
        id="push"
        title={t("Push-Benachrichtigungen", "Push notifications")}
        description={
          desktop
            ? t("Benachrichtigungen übernimmt die Desktop-App: Sie fragt, solange sie läuft, nach neuen Benachrichtigungen und zeigt sie als Mitteilungen des Systems mit der Zahl am App-Symbol. „Nicht stören“ und „Alle Profile“ findest du im Menü der App.", "Notifications are handled by the desktop app: while it runs, it asks for new notifications and shows them as system notifications with the count on the app icon. Find “Do Not Disturb” and “All Profiles” in the app's menu.")
            : t("Erhalte Hinweise zu neuen Kommentaren und Erwähnungen, auch wenn K-Note geschlossen ist. Auf dem Sperrbildschirm erscheint ein allgemeiner Hinweis ohne Dokumentinhalt.", "Get notified about new comments and mentions even when K-Note is closed. The lock screen shows a general notice without document content.")
        }
      >
        {desktop === "old" ? (
          <SettingRow label={t("Desktop-App", "Desktop app")} description={t("Aktualisiere die K-Note-Desktop-App, damit sie Benachrichtigungen anzeigt.", "Update the K-Note desktop app so it shows notifications.")}>
            <StatusBadge tone="warn">{t("Veraltet", "Outdated")}</StatusBadge>
          </SettingRow>
        ) : desktop?.notifications ? (
          <SettingRow
            label={t("Mitteilungen der Desktop-App", "Desktop app notifications")}
            description={desktopOn ? t("Die Desktop-App zeigt Mitteilungen an", "The desktop app shows notifications") : t("Die Desktop-App zeigt keine Mitteilungen an", "The desktop app does not show notifications")}
          >
            <StatusBadge tone={desktopOn ? "ok" : "off"}>{desktopOn ? t("An", "On") : t("Aus", "Off")}</StatusBadge>
            <button
              className="button primary"
              disabled={busy}
              onClick={toggleDesktop}
            >
              {desktopOn ? t("Mitteilungen ausschalten", "Turn off notifications") : t("Mitteilungen einschalten", "Turn on notifications")}
            </button>
          </SettingRow>
        ) : app ? (
          <SettingRow
            label={t("K-Note-App", "K-Note app")}
            description={subscribed ? t("Die K-Note-App erhält Benachrichtigungen", "The K-Note app receives notifications") : t("Die K-Note-App erhält keine Benachrichtigungen", "The K-Note app does not receive notifications")}
          >
            <StatusBadge tone={subscribed ? "ok" : "off"}>{subscribed ? t("An", "On") : t("Aus", "Off")}</StatusBadge>
            {app.openSettings && (
              <button className="button primary" onClick={() => app.openSettings?.()}>
                {t("App-Einstellungen öffnen", "Open app settings")}
              </button>
            )}
          </SettingRow>
        ) : installRequired ? (
          <SettingRow label={t("Auf diesem Gerät", "On this device")} description={iosHint}>
            <StatusBadge tone="warn">{t("Vom Home-Bildschirm öffnen", "Open from the Home Screen")}</StatusBadge>
          </SettingRow>
        ) : !supported ? (
          <SettingRow label={t("Auf diesem Gerät", "On this device")} description={t("Dieser Browser unterstützt Push hier nicht. Verwende eine sichere HTTPS-Adresse und einen unterstützten Browser.", "This browser does not support push here. Use a secure HTTPS address and a supported browser.")}>
            <StatusBadge tone="off">{t("Nicht unterstützt", "Not supported")}</StatusBadge>
          </SettingRow>
        ) : (
          <SettingRow
            label={t("Auf diesem Gerät", "On this device")}
            description={t("Gilt für die aktuelle Anmeldung auf diesem Gerät. Nach Abmeldung oder Ablauf der Sitzung ist eine erneute Aktivierung nötig.", "Applies to the current sign-in on this device. After signing out or when the session expires, enable it again.")}
          >
            <StatusBadge tone={subscribed ? "ok" : "off"}>{subscribed ? t("Aktiviert", "Enabled") : t("Deaktiviert", "Disabled")}</StatusBadge>
            <button className={`button${subscribed ? "" : " primary"}`} disabled={busy || !registration || !key} onClick={subscribed ? disable : enable}>
              {subscribed ? t("Push deaktivieren", "Disable push") : t("Push aktivieren", "Enable push")}
            </button>
          </SettingRow>
        )}
        {desktopTest && (
          <SettingRow
            wide
            anchor="desktop-notification-test"
            label={t("Auf diesem Computer", "On this computer")}
            description={t("Zeigt eine Mitteilung des Systems direkt hier, so wie neue Benachrichtigungen erscheinen.", "Shows a system notification right here, the way new notifications appear.")}
          >
            <DesktopNotificationTest test={desktopTest} os={desktopOs} />
          </SettingRow>
        )}
        {desktop !== "old" && (
          <SettingRow
            wide
            anchor="push-test"
            label={t("Testbenachrichtigung", "Test notification")}
            description={
              desktop
                ? t("Prüft, ob Benachrichtigungen auf deinen Handys, Tablets und in Browsern ankommen. Die Desktop-App erreicht dieser Test nicht: Sie holt Benachrichtigungen selbst ab.", "Checks whether notifications reach your phones, tablets and browsers. This test does not reach the desktop app: it fetches notifications itself.")
                : t("Prüft, ob Benachrichtigungen auf deinen Geräten ankommen, und zeigt pro Gerät, was passiert ist.", "Checks whether notifications reach your devices and shows what happened for each one.")
            }
          >
            <PushTest thisBrowser={thisBrowser} />
          </SettingRow>
        )}
        {!desktop && !app && !inApp && !installRequired && (
          <SettingRow label={t("iPhone und iPad", "iPhone and iPad")} description={iosHint}>
            {null}
          </SettingRow>
        )}
        {failure && <p role="alert">{failure}</p>}
        {message && (
          <p className="setting-note" role="status">
            {message}
          </p>
        )}
      </SettingGroup>
    );
  }
  return (
    <section className="settings-section push-settings">
      <h2>{t("Push-Benachrichtigungen", "Push notifications")}</h2>
      {!desktop && (
      <p>
        {t("Erhalte Hinweise zu neuen Kommentaren und Erwähnungen, auch wenn K-Note geschlossen ist. Auf dem Sperrbildschirm erscheint ein allgemeiner Hinweis ohne Dokumentinhalt.", "Get notified about new comments and mentions even when K-Note is closed. The lock screen shows a general notice without document content.")}
      </p>
      )}
      {/* The iOS steps matter on iOS; elsewhere they stay behind a disclosure. */}
      {desktop || app || inApp ? null : ios ? (
        <p className="muted">
          {t("Auf iPhone und iPad: K-Note in Safari über das Teilen-Menü zum Home-Bildschirm hinzufügen, von dort öffnen und Benachrichtigungen aktivieren. Benötigt iOS/iPadOS 16.4 oder neuer und HTTPS.", "On iPhone and iPad: add K-Note to the Home Screen in Safari via the share menu, open it from there and enable notifications. Requires iOS/iPadOS 16.4 or newer and HTTPS.")}
        </p>
      ) : (
        <details>
          <summary className="cursor-pointer text-md text-secondary-text">{t("Hinweis für iPhone und iPad", "Note for iPhone and iPad")}</summary>
          <p className="muted mt-1.5">
            {t("Auf iPhone und iPad: K-Note in Safari über das Teilen-Menü zum Home-Bildschirm hinzufügen, von dort öffnen und Benachrichtigungen aktivieren. Benötigt iOS/iPadOS 16.4 oder neuer und HTTPS.", "On iPhone and iPad: add K-Note to the Home Screen in Safari via the share menu, open it from there and enable notifications. Requires iOS/iPadOS 16.4 or newer and HTTPS.")}
          </p>
        </details>
      )}
      {desktop === "old" ? (
        <p role="status">
          {t("Aktualisiere die K-Note-Desktop-App, damit sie Benachrichtigungen anzeigt.", "Update the K-Note desktop app so it shows notifications.")}
        </p>
      ) : desktop?.notifications ? (
        <>
          <p>
            {t("Benachrichtigungen übernimmt die Desktop-App: Sie fragt, solange sie läuft, nach neuen Benachrichtigungen und zeigt sie als Mitteilungen des Systems mit der Zahl am App-Symbol. „Nicht stören“ und „Alle Profile“ findest du im Menü der App.", "Notifications are handled by the desktop app: while it runs, it asks for new notifications and shows them as system notifications with the count on the app icon. Find “Do Not Disturb” and “All Profiles” in the app's menu.")}
          </p>
          <p>
            {t("Status:", "Status:")}{" "}
            <strong>
              {desktopOn
                ? t("Die Desktop-App zeigt Mitteilungen an", "The desktop app shows notifications")
                : t("Die Desktop-App zeigt keine Mitteilungen an", "The desktop app does not show notifications")}
            </strong>
          </p>
          <div className={cn(PUSH_ACTIONS, "my-3 mx-0")}>
            <button
              className="button primary"
              disabled={busy}
              onClick={toggleDesktop}
            >
              {desktopOn ? t("Mitteilungen ausschalten", "Turn off notifications") : t("Mitteilungen einschalten", "Turn on notifications")}
            </button>
          </div>
          {desktopTest && <DesktopNotificationTest test={desktopTest} os={desktopOs} />}
        </>
      ) : app ? (
        <>
          <p>
            {t("Status:", "Status:")}{" "}
            <strong>
              {subscribed
                ? t("Die K-Note-App erhält Benachrichtigungen", "The K-Note app receives notifications")
                : t("Die K-Note-App erhält keine Benachrichtigungen", "The K-Note app does not receive notifications")}
            </strong>
          </p>
          {!testShown && primary}
        </>
      ) : installRequired ? (
        <p role="status">
          {t("Öffne K-Note zuerst über das Symbol auf deinem Home-Bildschirm.", "Open K-Note from the icon on your Home Screen first.")}
        </p>
      ) : !supported ? (
        <p role="status">
          {t("Dieser Browser unterstützt Push hier nicht. Verwende eine sichere HTTPS-Adresse und einen unterstützten Browser.", "This browser does not support push here. Use a secure HTTPS address and a supported browser.")}
        </p>
      ) : (
        <>
          <p>
            {t("Status:", "Status:")}{" "}
            <strong>
              {subscribed
                ? t("Auf diesem Gerät aktiviert", "Enabled on this device")
                : t("Auf diesem Gerät deaktiviert", "Disabled on this device")}
            </strong>
          </p>
          {!testShown && primary}
        </>
      )}
      {failure && <p role="alert">{failure}</p>}
      {message && <p role="status">{message}</p>}
      {testShown && <PushTest thisBrowser={thisBrowser} actions={primaryButton} />}
      {!desktop && (
        <p className="muted">
          {t("Die Aktivierung gilt für die aktuelle Anmeldung auf diesem Gerät. Nach Abmeldung oder Ablauf der Sitzung ist eine erneute Aktivierung nötig.", "Enabling applies to the current sign-in on this device. After signing out or when the session expires, enable it again.")}
        </p>
      )}
    </section>
  );
}
