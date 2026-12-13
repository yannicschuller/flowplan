"use client";
// Settings → Konto & Sicherheit: where this person is signed in, with
// "Sign out" per device and for all other devices – a wide row of the
// "Anmeldung & Sicherheit" card.
import { AuthNotice, authRefusal } from "./auth-action";
import { accountMessage } from "./account-message";
import { displayDateTime } from "@/modules/shared/display-date";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useState } from "react";
import { Desktop, DeviceMobile, Globe } from "@phosphor-icons/react";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import { api } from "@/modules/ui/ui/ui";
import { clearAccountData } from "./sign-out";

type Session = {
  id: string;
  current: boolean;
  app: string;
  browser: string;
  system: string;
  createdAt: number | null;
  lastSeen: number | null;
  expires: number;
  remember: boolean;
  widgetsOnly?: boolean;
};

async function end(body: { id?: string; others?: boolean }): Promise<{ ended: number; current: boolean }> {
  const response = await fetch("/api/sessions/end", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new AuthNotice(authRefusal(response.status, serverMessage(result?.error), body, body.id));
  return result;
}

export function MySessions({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    const result = await api<{ sessions: Session[] }>("/api/sessions", undefined, {}, signal);
    if (!signal?.aborted) setSessions(result.sessions);
  }, []);
  const refresh = useCallback((signal: AbortSignal) => {
    load(signal).catch((cause) => {
      if (!signal.aborted) onError(accountMessage(cause));
    });
  }, [load, onError]);
  useSubscription(() => {
    const controller = new AbortController();
    refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);
  const when = (ms: number | null) => (ms ? displayDateTime(ms) : "–");
  const others = sessions ? sessions.filter((s) => !s.current).length : 0;
  const signOut = async (body: { id?: string; others?: boolean }) => {
    try {
      const result = await end(body);
      if (result.current) {
        // This device signed out: as with the account menu (#501).
        await clearAccountData();
        location.reload();
      } else await load();
    } catch (e) {
      onError(accountMessage(e));
    }
  };
  return (
    <div className="setting-row wide" id="sessions">
      <div className="my-sessions-head flex flex-wrap items-start justify-between gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-16)]">
        <div className="setting-text display-grid min-w-[0]">
          <span className="setting-label">{t("Angemeldete Geräte", "Signed-in devices")}</span>
          <small>{t("Wo du gerade angemeldet bist. Abmelden beendet die Sitzung auf dem Gerät sofort.", "Where you are signed in right now. Signing out ends the session on that device at once.")}</small>
        </div>
        {others > 0 && (
          <button type="button" className="button" onClick={() => signOut({ others: true })}>
            {t("Alle anderen Geräte abmelden", "Sign out all other devices")}
          </button>
        )}
      </div>
      {!sessions ? (
        <p className="settings-loading" role="status">
          {t("Wird geladen …", "Loading …")}
        </p>
      ) : (
        <ul className="my-sessions">
          {sessions.map((s) => {
            const Icon = s.app === "Flowplan desktop" ? Desktop : ["iPhone", "Android"].includes(s.system) || s.app ? DeviceMobile : Globe;
            // Sessions from before this list have no device details.
            const app = s.app === "Flowplan desktop" ? "K-Note desktop" : s.app === "Flowplan app" ? "K-Note app" : s.app;
            const name = app || s.browser || s.system ? [app || s.browser, s.system].filter(Boolean).join(t(" auf ", " on ")) : t("Unbekanntes Gerät", "Unknown device");
            return (
              <li key={s.id}>
                <Icon size={20} aria-hidden />
                <span>
                  <strong>{name}</strong>
                  <small>
                    {t("Zuletzt aktiv", "Last active")}: {when(s.lastSeen || s.createdAt)} · {s.remember ? t("bleibt angemeldet bis spätestens", "stays signed in until at most") : t("endet", "ends")} {when(s.expires)}
                  </small>
                </span>
                {s.current && <StatusBadge tone="ok">{t("Dieses Gerät", "This device")}</StatusBadge>}
                {s.widgetsOnly && (
                  <StatusBadge
                    tone="off"
                    title={t("Profil in der App gerade nicht aktiv: Widgets bleiben aktuell, Benachrichtigungen gehen an das aktive Profil.", "Profile not active in the app right now: widgets stay up to date, notifications go to the active profile.")}
                  >
                    {t("Nur Widgets", "Widgets only")}
                  </StatusBadge>
                )}
                <button type="button" className="button compact" aria-label={s.current ? t("Auf diesem Gerät abmelden", "Sign out on this device") : t(`${name} abmelden`, `Sign out ${name}`)} onClick={() => signOut({ id: s.id })}>
                  {t("Abmelden", "Sign out")}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
