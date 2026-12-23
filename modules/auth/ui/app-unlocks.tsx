"use client";
// Settings → Konto & Sicherheit, next to the passkeys: the apps (iPhone,
// iPad, Android) where journals with a PIN and protected pages unlock with
// Face ID, Touch ID or the fingerprint (modules/auth/app-unlock.ts). Each belongs to
// that app's session; "Entfernen" ends it at once. Shown only while there
// is one.
import { useCallback, useState } from "react";
import { DeviceMobile } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { shownDevice } from "@/modules/shared/device-name";
import { clockOptions } from "@/modules/ui/clock";
import { useT } from "@/modules/i18n/ui/i18n";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import { reportError } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { errorMessage } from "@/modules/platform/error-message";
import { post } from "./sign-in-methods";

type AppUnlockKey = { id: string; label: string; createdAt: number; lastUsedAt: number | null; locks: number; current: boolean };

export function AppUnlocksRow() {
  const t = useT();
  const [keys, setKeys] = useState<AppUnlockKey[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async (signal: AbortSignal) => (await post<{ keys: AppUnlockKey[] }>("app-unlocks", {}, signal)).keys, []);
  useAbortableTask(load, { onSuccess: setKeys, onError: () => setKeys([]) });
  if (!keys.length) return null;
  const when = (ms: number) => new Date(ms).toLocaleString(LOCALE_TAG, clockOptions({ day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }));
  const remove = async (id: string) => {
    setError("");
    try {
      setKeys((await post<{ keys: AppUnlockKey[] }>("app-unlock-remove", { id })).keys);
    } catch (e) {
      setError(errorMessage(e) ?? "");
    }
  };
  return (
    <div className="setting-row wide" id="app-unlock">
      <div className="my-sessions-head flex flex-wrap items-start justify-between gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-16)]">
        <div className="setting-text display-grid min-w-[0]">
          <span className="setting-label">{t("Entsperren in der App", "Unlocking in the app")}</span>
          <small>
            {t(
              "Hier öffnen Face ID, Touch ID oder der Fingerabdruck Journale mit PIN und geschützte Seiten, die du dort einmal mit PIN oder Passwort entsperrt hast. Abmelden auf dem Gerät beendet es auch.",
              "Here Face ID, Touch ID or the fingerprint open journals with a PIN and protected pages you unlocked there once with the PIN or password. Signing out on the device ends it too.",
            )}
          </small>
        </div>
      </div>
      {error && (
        <p className="journal-lock-error" role="alert">
          {error}
        </p>
      )}
      <ul className="my-sessions">
        {keys.map((key) => (
          <li key={key.id}>
            <DeviceMobile size={20} aria-hidden />
            <span>
              <strong>{shownDevice(key.label) || t("App", "App")}</strong>
              <small>
                {t("Eingerichtet", "Set up")}: {when(key.createdAt)}
                {key.lastUsedAt ? ` · ${t("zuletzt benutzt", "last used")}: ${when(key.lastUsedAt)}` : ""} · {t(`${key.locks} Sperren`, `${key.locks} locks`)}
              </small>
            </span>
            {key.current && <StatusBadge tone="ok">{t("Dieses Gerät", "This device")}</StatusBadge>}
            <button type="button" className="button compact" onClick={() => { remove(key.id).catch(reportError); }}>
              {t("Entfernen", "Remove")}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
