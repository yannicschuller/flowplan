"use client";
// "Testbenachrichtigung auf diesem Computer" (flowplan#1241): in the desktop
// app the push test (modules/notifications/ui/push-test.tsx) reaches phones and browsers
// only – the desktop app has no push subscription, it asks the instance for
// new notifications itself. This button asks the app to show one system
// notification right here, through the same path as the real ones
// (FlowplanDesktop.notifications.test, flowplan-desktop 1.5.1 and newer;
// older versions have no such method and get no button).
import { useState } from "react";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import type { DesktopNotificationTestResult } from "@/modules/ui/native-app";
import { cn } from "@/modules/ui/cn";
import { errorMessage } from "@/modules/platform/error-message";
import { PUSH_ACTIONS } from "./push-test";

type Translate = Awaited<ReturnType<typeof useT>>;

// Where the system's own switches are.
function systemHint(t: Translate, os: string | undefined) {
  if (os === "win32")
    return t(
      "Erscheint sie nicht, prüfe in Windows unter Einstellungen → System → Benachrichtigungen, ob K-Note Benachrichtigungen senden darf und „Nicht stören“ aus ist.",
      "If it does not appear, check in Windows under Settings → System → Notifications that K-Note may send notifications and “Do not disturb” is off.",
    );
  if (os === "darwin")
    return t(
      "Erscheint sie nicht, prüfe unter Systemeinstellungen → Mitteilungen → K-Note, ob Mitteilungen erlaubt sind und kein Fokus aktiv ist.",
      "If it does not appear, check in System Settings → Notifications → K-Note that notifications are allowed and no Focus is on.",
    );
  return t(
    "Erscheint sie nicht, prüfe die Benachrichtigungseinstellungen deines Systems und ob „Nicht stören“ aus ist.",
    "If it does not appear, check your system's notification settings and that “Do not disturb” is off.",
  );
}

export function desktopTestText(t: Translate, result: DesktopNotificationTestResult, os: string | undefined) {
  if (result.throttled) return t("Bitte warte einen Moment und versuche es dann noch einmal.", "Please wait a moment, then try again.");
  if (!result.supported)
    return t(
      "Dieses System zeigt keine Mitteilungen an. Unter Linux braucht es dafür einen Benachrichtigungsdienst der Arbeitsumgebung.",
      "This system does not show notifications. On Linux this needs a notification service of the desktop environment.",
    );
  const off = result.enabled
    ? ""
    : " " + t("Die Mitteilungen der Desktop-App sind ausgeschaltet: Neue Benachrichtigungen erscheinen erst, wenn du sie einschaltest.", "The desktop app's notifications are turned off: new notifications only appear once you turn them on.");
  if (!result.shown) return t("Das System hat die Mitteilung abgelehnt.", "The system refused the notification.") + " " + systemHint(t, os) + off;
  return t("Die Testbenachrichtigung wurde an das System übergeben.", "The test notification was handed to the system.") + " " + systemHint(t, os) + off;
}

export default function DesktopNotificationTest({ test, os }: { test: () => Promise<DesktopNotificationTestResult>; os?: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <div className="display-grid gap-2.5 min-w-0">
      <div className={cn(PUSH_ACTIONS, "m-0")}>
        <ConfirmButton
          className="button"
          disabled={busy}
          done={t("Gesendet", "Sent")}
          onClick={async () => {
            setBusy(true);
            setMessage("");
            try {
              const result = await test();
              setMessage(desktopTestText(t, result, os));
              return result.shown;
            } catch (error) {
              setMessage(errorMessage(error) ?? "");
              return false;
            } finally {
              setBusy(false);
            }
          }}
        >
          {t("Testbenachrichtigung auf diesem Computer", "Test notification on this computer")}
        </ConfirmButton>
      </div>
      {message && (
        <p className="setting-note" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
