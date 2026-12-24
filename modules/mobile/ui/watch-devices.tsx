"use client";
// Settings → Account → Account actions, below the signed-in devices: the
// Apple Watches the iPhone app signed in (#1471, modules/mobile/watch-tokens.ts) with
// "Remove" each, and the database properties pinned as quick actions for the
// watch (modules/mobile/watch-pins.ts; pinned from the iPhone app). Shown only while
// there is one of them, and only in the iPhone app.
import { useState } from "react";
import { z } from "zod";
import { Lightning, Watch } from "@phosphor-icons/react";
import { serverMessage } from "@/modules/i18n/server-message";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { clockOptions } from "@/modules/ui/clock";
import { nativeApp } from "@/modules/ui/native-app";
import { useT } from "@/modules/i18n/ui/i18n";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { JsonValue } from "@/modules/shared/json-value";

const watchList = z.object({
  watches: z.array(z.object({ id: z.string(), name: z.string(), model: z.string(), platform: z.string(), appVersion: z.string(), createdAt: z.number(), lastUsedAt: z.number(), approvals: z.boolean() })),
});
const pinList = z.object({
  pins: z.array(z.object({ id: z.string(), kind: z.enum(["field", "view", "habits"]), label: z.string(), database: z.string(), field: z.string() })),
});
type WatchEntry = z.infer<typeof watchList>["watches"][number];
type Pin = z.infer<typeof pinList>["pins"][number];
const refusal = z.object({ error: z.string() });

async function request(method: "GET" | "DELETE", path: string, signal?: AbortSignal): Promise<JsonValue> {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, signal });
  const data: JsonValue = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(serverMessage(refusal.safeParse(data).data?.error) || response.statusText);
  return data;
}

// Answered only to the iPhone app's own sign-in (modules/mobile/watch-tokens.ts):
// a browser would get two 403 on every visit (#1580).
async function loadDevices(signal: AbortSignal) {
  if (nativeApp()?.platform !== "ios") return { watches: [], pins: [] };
  const [watches, pins] = await Promise.all([request("GET", "/api/watch/devices", signal), request("GET", "/api/watch/pins", signal)]);
  return { watches: watchList.parse(watches).watches, pins: pinList.parse(pins).pins };
}

export function WatchDevicesRow() {
  const t = useT();
  const [watches, setWatches] = useState<WatchEntry[]>([]);
  const [pins, setPins] = useState<Pin[]>([]);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const show = (devices: { watches: WatchEntry[]; pins: Pin[] }) => {
    setWatches(devices.watches);
    setPins(devices.pins);
  };
  useAbortableTask(loadDevices, { reload, onSuccess: show, onError: () => show({ watches: [], pins: [] }) });
  if (!watches.length && !pins.length) return null;
  const when = (ms: number) => new Date(ms).toLocaleString(LOCALE_TAG, clockOptions({ day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }));
  const remove = async (path: string) => {
    setError("");
    try {
      await request("DELETE", path);
      setReload((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const pinName = (pin: Pin) =>
    pin.label || (pin.kind === "habits" ? pin.database || t("Gewohnheiten", "Habits") : [pin.database, pin.field].filter(Boolean).join(" · ") || t("Schnellaktion", "Quick action"));
  return (
    <div className="setting-row wide" id="watches">
      <div className="my-sessions-head flex flex-wrap items-start justify-between gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-16)]">
        <div className="setting-text display-grid min-w-[0]">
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
              <button type="button" className="button compact" aria-label={t(`${watch.name || "Uhr"} entfernen`, `Remove ${watch.name || "watch"}`)} onClick={() => remove(`/api/watch/token?id=${encodeURIComponent(watch.id)}`)}>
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
                <button type="button" className="button compact" aria-label={t(`${pinName(pin)} lösen`, `Unpin ${pinName(pin)}`)} onClick={() => remove(`/api/watch/pins?id=${encodeURIComponent(pin.id)}`)}>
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
