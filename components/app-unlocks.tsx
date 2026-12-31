"use client";
// Settings → Konto & Sicherheit, next to the passkeys: the apps (iPhone,
// iPad, Android) where journals with a PIN and protected pages unlock with
// Face ID, Touch ID or the fingerprint (lib/app-unlock.ts). Each belongs to
// that app's session; "Entfernen" ends it at once. Shown only while there
// is one.
import { useCallback, useEffect, useState } from "react";
import { DeviceMobile } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { clockOptions } from "@/lib/clock";
import { confirmDanger } from "./confirm-dialog";
import { useT } from "./i18n";
import { StatusBadge } from "./settings-ui";
import { post } from "./sign-in-methods";

type AppUnlockKey = { id: string; label: string; createdAt: number; lastUsedAt: number | null; locks: number; current: boolean };

export function AppUnlocksRow() {
  const t = useT();
  const [keys, setKeys] = useState<AppUnlockKey[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(
    () =>
      post<{ keys: AppUnlockKey[] }>("app-unlocks", {})
        .then((r) => setKeys(r.keys))
        .catch(() => setKeys([])),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!keys.length) return null;
  const when = (ms: number) => new Date(ms).toLocaleString(LOCALE_TAG, clockOptions({ day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }));
  const remove = async ({ id, label }: AppUnlockKey) => {
    const name = label || t("App", "App");
    if (!(await confirmDanger(t(`„${name}“ entfernen? Die App fragt danach wieder nach PIN und Passwort.`, `Remove “${name}”? The app then asks for the PIN and password again.`), t("Entfernen", "Remove")))) return;
    setError("");
    try {
      setKeys((await post<{ keys: AppUnlockKey[] }>("app-unlock-remove", { id })).keys);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="setting-row wide" id="app-unlock">
      <div className="my-sessions-head">
        <div className="setting-text">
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
              <strong>{key.label || t("App", "App")}</strong>
              <small>
                {t("Eingerichtet", "Set up")}: {when(key.createdAt)}
                {key.lastUsedAt ? ` · ${t("zuletzt benutzt", "last used")}: ${when(key.lastUsedAt)}` : ""} · {t(`${key.locks} Sperren`, `${key.locks} locks`)}
              </small>
            </span>
            {key.current && <StatusBadge tone="ok">{t("Dieses Gerät", "This device")}</StatusBadge>}
            <button type="button" className="button compact" aria-label={`${t("Entfernen", "Remove")}: ${key.label || t("App", "App")}`} onClick={() => void remove(key)}>
              {t("Entfernen", "Remove")}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
