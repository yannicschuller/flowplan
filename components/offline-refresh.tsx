"use client";
// Keeps the offline copy of this device up to date while the app is open:
// after the start, when the connection comes back, when the app returns to
// the foreground and every 6 hours while it is visible. Each run asks the
// server what changed and fetches only that (components/offline.ts). It does
// so without a word (#1514): how far an update is stands in Settings →
// Offline & devices; the sidebar speaks up only when something is wrong
// (lib/offline-copy-hint.ts).
import { useEffect, useRef, useState } from "react";
import { WarningCircle } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { OLD_COPY, offlineCopyHint, type OfflineCopyHint, type OfflineRunStatus } from "@/lib/offline-copy-hint";
import { settingsHash } from "@/lib/settings-sections";
import { BUILD_META } from "@/lib/stale-copy";
import { useT } from "./i18n";
import { setOfflineCopy } from "./page-rows";
import {
  OFFLINE_CHANGED,
  OFFLINE_SYNC,
  offlineLastRun,
  offlineMarker,
  offlineSupported,
  persistOffline,
  refreshOffline,
  registerPeriodicSync,
  type OfflineMarker,
} from "./offline";

// Sent by the app (flowplan-app src/bridge-script.ts offlineRefreshScript).
const APP_REFRESH = "flowplan:offline-refresh";
const MINUTE = 60_000,
  HOUR = 60 * MINUTE;
const INTERVAL = 6 * HOUR;

// `note`: the date of an old copy while offline, above the page. `hint`:
// what is wrong with the copy, for the sidebar (OfflineCopyWarning).
export function useOfflineRefresh(userId: string, online: boolean) {
  const t = useT();
  const [marker, setMarker] = useState<OfflineMarker | null>(null);
  const [status, setStatus] = useState<OfflineRunStatus | null>(null);
  const lastAttempt = useRef(0);
  useEffect(() => {
    if (!offlineSupported()) return;
    let stopped = false;
    const load = () =>
      void offlineMarker().then((m) => {
        if (stopped) return;
        setOfflineCopy(!!m);
        setMarker(m?.user === userId ? m : null);
      });
    // Runs when the copy is older than minAge; one attempt per minute at most.
    const run = async (minAge: number) => {
      const current = await offlineMarker();
      if (stopped || current?.user !== userId || !navigator.onLine) return;
      if (Date.now() - (current.lastRefresh || 0) < minAge || Date.now() - lastAttempt.current < MINUTE) return;
      lastAttempt.current = Date.now();
      // How it ended comes with OFFLINE_SYNC below.
      await refreshOffline().catch(() => undefined);
      load();
    };
    load();
    // Every run of this tab counts, "Update now" in the settings too (#1741).
    const ended = () => setStatus(offlineLastRun());
    ended();
    // After the first render, so the start stays fast – right away when the
    // copy belongs to another build than this page (an update, #61): its
    // page and files are stored again before they are needed offline.
    const start = setTimeout(() => {
      const build = document.querySelector<HTMLMetaElement>(`meta[name="${BUILD_META}"]`)?.content;
      void offlineMarker().then((current) => {
        // Persistent storage on every start while offline use is on (#417):
        // the browser may have refused it before, or the person cleared it.
        if (current?.user === userId) void persistOffline();
        return run(build && current?.app?.build && current.app.build !== build ? 0 : 5 * MINUTE);
      });
      void registerPeriodicSync();
    }, 3000);
    const back = () => void run(0);
    const visible = () => {
      if (document.visibilityState === "visible") void run(30 * MINUTE);
    };
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void run(INTERVAL);
    }, 10 * MINUTE);
    // Periodic Background Sync with the app open: this window refreshes.
    const message = (e: MessageEvent) => {
      if (e.data?.type === "flowplan-offline-refresh") void run(MINUTE);
    };
    // The iPhone and iPad app asks when it comes to the foreground (and in
    // its background task, when iOS lets the page run).
    const app = () => void run(5 * MINUTE);
    window.addEventListener(APP_REFRESH, app);
    window.addEventListener("online", back);
    window.addEventListener(OFFLINE_CHANGED, load);
    window.addEventListener(OFFLINE_SYNC, ended);
    document.addEventListener("visibilitychange", visible);
    navigator.serviceWorker?.addEventListener("message", message);
    return () => {
      stopped = true;
      clearTimeout(start);
      clearInterval(timer);
      window.removeEventListener(APP_REFRESH, app);
      window.removeEventListener("online", back);
      window.removeEventListener(OFFLINE_CHANGED, load);
      window.removeEventListener(OFFLINE_SYNC, ended);
      document.removeEventListener("visibilitychange", visible);
      navigator.serviceWorker?.removeEventListener("message", message);
    };
  }, [userId]);
  const updated = marker ? marker.lastRefresh || marker.since : 0;
  const age = updated ? Date.now() - updated : null;
  const note =
    !online && age !== null && age > OLD_COPY ? (
      <div className="offline-copy-age" role="note">
        {t("Offline-Kopie vom", "Offline copy from")} {shortDate(updated)}
      </div>
    ) : null;
  const hint = online && marker ? offlineCopyHint(status, age) : null;
  return { note, hint, updated };
}
const shortDate = (time: number) => new Date(time).toLocaleDateString(LOCALE_TAG, { day: "numeric", month: "short" });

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
          <small>{hint === "storage" ? t("Zu wenig Speicher auf diesem Gerät", "Too little storage on this device") : `${t("Offline-Kopie vom", "Offline copy from")} ${shortDate(updated)}`}</small>
        </span>
      </a>
    </div>
  );
}
