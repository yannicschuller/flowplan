"use client";
// Keeps the offline copy of this device up to date while the app is open:
// after the start, when the connection comes back, when the app returns to
// the foreground and every 6 hours while it is visible. Each run asks the
// server what changed and fetches only that (modules/offline/ui/offline.ts). It does
// so without a word (#1514): how far an update is stands in Settings →
// Offline & devices; the sidebar speaks up only when something is wrong
// (modules/offline/offline-copy-hint.ts).
import { displayDate } from "@/modules/shared/display-date";
import { useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { WarningCircle } from "@phosphor-icons/react";
import { OLD_COPY, offlineCopyHint, type OfflineCopyHint, type OfflineRunStatus } from "@/modules/offline/offline-copy-hint";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { BUILD_META } from "@/modules/platform/stale-copy";
import { useT } from "@/modules/i18n/ui/i18n";
import { OFFLINE_SYNC, offlineLastRun, persistOffline, refreshOffline, registerPeriodicSync, warnRefreshFailure } from "./offline";
import { useOfflineMarker } from "./use-offline-keep";
import { offlineMarker, offlineSupported } from "@/modules/ui/offline-marker";

// Sent by the app (flowplan-app src/bridge-script.ts offlineRefreshScript).
const APP_REFRESH = "flowplan:offline-refresh";
const MINUTE = 60_000,
  HOUR = 60 * MINUTE;
const INTERVAL = 6 * HOUR;

// `note`: the date of an old copy while offline, above the page. `hint`:
// what is wrong with the copy, for the sidebar (OfflineCopyWarning).
export function useOfflineRefresh(userId: string, online: boolean) {
  const t = useT();
  const { marker, reload: load } = useOfflineMarker(userId);
  const [status, setStatus] = useState<OfflineRunStatus | null>(null);
  const lastAttempt = useRef(0);
  useSubscription(() => {
    if (!offlineSupported()) return () => {};
    let stopped = false;
    // Runs when the copy is older than minAge; one attempt per minute at most.
    const refresh = async (minAge: number) => {
      const current = await offlineMarker();
      if (stopped || current?.user !== userId || !navigator.onLine) return;
      if (Date.now() - (current.lastRefresh || 0) < minAge || Date.now() - lastAttempt.current < MINUTE) return;
      lastAttempt.current = Date.now();
      // How it ended comes with OFFLINE_SYNC below.
      try {
        await refreshOffline();
      } catch (error) {
        // An unexpected failure (the expected ones are a status): the next run tries again.
        // A fixed text: the error's message can quote the server's answer.
        warnRefreshFailure(error);
      }
      if (!stopped) load();
    };
    const run = (minAge: number) => {
      refresh(minAge).catch(() => console.warn("Offline refresh check failed"));
    };
    // Every run of this tab counts, "Update now" in the settings too (#1741).
    const ended = () => setStatus(offlineLastRun());
    ended();
    // After the first render, so the start stays fast – right away when the
    // copy belongs to another build than this page (an update, #61): its
    // page and files are stored again before they are needed offline.
    const start = setTimeout(() => {
      const build = document.querySelector<HTMLMetaElement>(`meta[name="${BUILD_META}"]`)?.content;
      offlineMarker().then((current) => {
        if (stopped) return;
        // Persistent storage on every start while offline use is on (#417):
        // the browser may have refused it before, or the person cleared it.
        if (current?.user === userId) persistOffline().catch(() => console.warn("Offline persistence request failed"));
        run(build && current?.app?.build && current.app.build !== build ? 0 : 5 * MINUTE);
      }).catch(() => console.warn("Offline startup check failed"));
      registerPeriodicSync().catch(() => console.warn("Offline periodic sync registration failed"));
    }, 3000);
    const back = () => run(0);
    const visible = () => {
      if (document.visibilityState === "visible") run(30 * MINUTE);
    };
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") run(INTERVAL);
    }, 10 * MINUTE);
    // Periodic Background Sync with the app open: this window refreshes.
    const message = (e: MessageEvent) => {
      if (e.data?.type === "flowplan-offline-refresh") run(MINUTE);
    };
    // The iPhone and iPad app asks when it comes to the foreground (and in
    // its background task, when iOS lets the page run).
    const app = () => run(5 * MINUTE);
    window.addEventListener(APP_REFRESH, app);
    window.addEventListener("online", back);
    window.addEventListener(OFFLINE_SYNC, ended);
    document.addEventListener("visibilitychange", visible);
    navigator.serviceWorker?.addEventListener("message", message);
    return () => {
      stopped = true;
      clearTimeout(start);
      clearInterval(timer);
      window.removeEventListener(APP_REFRESH, app);
      window.removeEventListener("online", back);
      window.removeEventListener(OFFLINE_SYNC, ended);
      document.removeEventListener("visibilitychange", visible);
      navigator.serviceWorker?.removeEventListener("message", message);
    };
  }, [userId, load]);
  const updated = marker?.lastRefresh || marker?.since || 0;
  // The marker is read after the first render, so this never differs from
  // what the server rendered.
  const age = updated ? Date.now() - updated : null;
  const note =
    !online && age !== null && age > OLD_COPY ? (
      <div className="offline-copy-age text-muted-foreground [font-size:var(--text-sm)] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]" role="note">
        {t("Offline-Kopie vom", "Offline copy from")} {displayDate(updated)}
      </div>
    ) : null;
  const hint = online && marker ? offlineCopyHint(status, age) : null;
  return { note, hint, updated };
}

// At the bottom of the sidebar, like "Install the app": leads to the copy's
// settings, where "Update now" and the storage are.
export function OfflineCopyWarning({ hint, updated, onOpen }: { hint: OfflineCopyHint; updated: number; onOpen?: () => void }) {
  const t = useT();
  if (!hint) return null;
  return (
    <div className="install-hint offline-copy-warning">
      <a className="install-hint-link" href={settingsHash({ area: "settings", section: "devices", anchor: "offline" })} onClick={onOpen}>
        <WarningCircle size={18} aria-hidden />
        <span>
          <strong>{t("Offline-Kopie nicht aktuell", "Offline copy not up to date")}</strong>
          <small>{hint === "storage" ? t("Zu wenig Speicher auf diesem Gerät", "Too little storage on this device") : `${t("Offline-Kopie vom", "Offline copy from")} ${displayDate(updated)}`}</small>
        </span>
      </a>
    </div>
  );
}
