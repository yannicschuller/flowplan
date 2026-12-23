"use client";
// Settings → Account → Account actions, below the signed-in devices: the
// Apple Watches the iPhone app signed in (#1471, lib/watch-tokens.ts) with
// "Remove" each, and the database properties pinned as quick actions for the
// watch (lib/watch-pins.ts; pinned from the iPhone app). Shown only while
// there is one of them, and only in the iPhone app.
import { useCallback, useEffect, useState } from "react";
import { Lightning, Watch } from "@phosphor-icons/react";
import { serverMessage } from "@/lib/server-message";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { clockOptions } from "@/lib/clock";
import { nativeApp } from "@/lib/native-app";
import { useT } from "./i18n";
import { StatusBadge } from "./settings-ui";

type WatchEntry = { id: string; name: string; model: string; platform: string; appVersion: string; createdAt: number; lastUsedAt: number; approvals: boolean };
type Pin = { id: string; kind: "field" | "view" | "habits"; label: string; database: string; field: string };

async function request<T>(method: "GET" | "DELETE", path: string): Promise<T> {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json" } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(serverMessage((data as { error?: string }).error) || response.statusText);
  return data as T;
}

export function WatchDevicesRow() {
  const t = useT();
  const [watches, setWatches] = useState<WatchEntry[]>([]);
  const [pins, setPins] = useState<Pin[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const [w, p] = await Promise.all([request<{ watches: WatchEntry[] }>("GET", "/api/watch/devices"), request<{ pins: Pin[] }>("GET", "/api/watch/pins")]);
      setWatches(w.watches);
      setPins(p.pins);
    } catch {
      setWatches([]);
      setPins([]);
    }
  }, []);
  useEffect(() => {
    // Answered only to the iPhone app's own sign-in (lib/watch-tokens.ts):
    // a browser would get two 403 on every visit (#1580).
    if (nativeApp()?.platform === "ios") void load();
  }, [load]);
  if (!watches.length && !pins.length) return null;
  const when = (ms: number) => new Date(ms).toLocaleString(LOCALE_TAG, clockOptions({ day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }));
  const remove = async (path: string) => {
    setError("");
    try {
      await request("DELETE", path);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const pinName = (pin: Pin) =>
    pin.label || (pin.kind === "habits" ? pin.database || t("Gewohnheiten", "Habits") : [pin.database, pin.field].filter(Boolean).join(" · ") || t("Schnellaktion", "Quick action"));
  return (
    <div className="setting-row wide" id="watches">
      <div className="my-sessions-head">
        <div className="setting-text">
          <span className="setting-label">{t("Uhren", "Watches")}</span>
          <small>
            {t(
              "Die Apple Watch meldet sich über die iPhone-App an und darf nur Aufgaben, Termine, Chat, Timer, Journal und angeheftete Schnellaktionen nutzen. Entfernen meldet sie sofort ab; Abmelden in der iPhone-App auch.",
              "The Apple Watch signs in through the iPhone app and may only use tasks, events, chat, timers, the journal and pinned quick actions. Removing it signs it out at once; so does signing out in the iPhone app.",
            )}
          </small>
        </div>
      </div>
      {error && (
        <p className="journal-lock-error" role="alert">
          {error}
        </p>
      )}
      {watches.length > 0 && (
        <ul className="my-sessions">
          {watches.map((watch) => (
            <li key={watch.id}>
              <Watch size={20} aria-hidden />
              <span>
                <strong>{watch.name || watch.model || t("Uhr", "Watch")}</strong>
                <small>
                  {[watch.model && watch.name ? watch.model : "", watch.appVersion].filter(Boolean).join(" · ")}
                  {watch.model || watch.appVersion ? " · " : ""}
                  {t("Zuletzt aktiv", "Last active")}: {when(watch.lastUsedAt)}
                </small>
              </span>
              {watch.approvals && <StatusBadge tone="info">{t("Freigaben", "Approvals")}</StatusBadge>}
              <button type="button" className="button compact" aria-label={t(`${watch.name || "Uhr"} entfernen`, `Remove ${watch.name || "watch"}`)} onClick={() => void remove(`/api/watch/token?id=${encodeURIComponent(watch.id)}`)}>
                {t("Entfernen", "Remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {pins.length > 0 && (
        <>
          <span className="setting-label">{t("Schnellaktionen auf der Uhr", "Quick actions on the watch")}</span>
          <ul className="my-sessions">
            {pins.map((pin) => (
              <li key={pin.id}>
                <Lightning size={20} aria-hidden />
                <span>
                  <strong>{pinName(pin)}</strong>
                  <small>{pin.kind === "habits" ? t("Gewohnheiten zum Abhaken", "Habits to tick off") : pin.kind === "view" ? t("Die ersten Einträge einer Ansicht", "The first records of a view") : t("Ein Eintrag", "One record")}</small>
                </span>
                <button type="button" className="button compact" aria-label={t(`${pinName(pin)} lösen`, `Unpin ${pinName(pin)}`)} onClick={() => void remove(`/api/watch/pins?id=${encodeURIComponent(pin.id)}`)}>
                  {t("Lösen", "Unpin")}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
