"use client";
// "Neue Mails im Hintergrund prüfen (nur auf diesem Gerät)": a section of
// the mail settings, only in the iPhone, iPad and Android app
// (window.FlowplanApp.mailWatch, lib/mail-app/app-watch.ts). Per account the
// app gets its sign-in once and checks the inbox itself; nothing of it goes
// to the instance.
import { useCallback, useEffect, useState } from "react";
import { accountLabel, type MailAccount } from "@/lib/mail-app/accounts";
import { appMailWatch, watchErrorKey, watchPayload, type WatchStatus } from "@/lib/mail-app/app-watch";
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "../i18n";
import { useMail } from "./use-mail";

export function AppWatchSettings() {
  const t = useT();
  const { runtime, snapshot } = useMail();
  const [bridge] = useState(() => appMailWatch());
  const [status, setStatus] = useState<WatchStatus | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!bridge) return;
    const answer = await bridge.status();
    if (answer.ok) setStatus({ available: answer.available !== false, permission: answer.permission ?? "undetermined", accounts: answer.accounts ?? [] });
  }, [bridge]);
  useEffect(() => {
    void load();
  }, [load]);
  // The first check runs a moment after the switch, later ones while the
  // settings stay open: look again, sooner while one was not checked yet.
  const waiting = !!status?.accounts.some((a) => !a.checkedAt && !a.error);
  const watching = !!status?.accounts.length;
  useEffect(() => {
    if (!watching) return;
    const look = () => {
      if (document.visibilityState === "visible") void load().catch(() => undefined);
    };
    const every = setInterval(look, waiting ? 3000 : 30_000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(every);
      document.removeEventListener("visibilitychange", look);
    };
  }, [load, waiting, watching]);
  if (!bridge || !status || !status.available || !snapshot.accounts.length) return null;

  const watched = new Map(status.accounts.map((a) => [a.accountId, a]));
  const toggle = async (account: MailAccount, on: boolean) => {
    setBusy(account.id);
    setError("");
    try {
      if (on) {
        const payload = await watchPayload(account, runtime.boot.oauth.microsoft);
        if (!payload) throw new Error(t("Dieses Konto kann die App nicht prüfen.", "The app cannot check this account."));
        const answer = await bridge.watch(payload);
        if (!answer.ok)
          throw new Error(
            answer.error === "limit"
              ? t("Die App prüft höchstens 10 Postfächer.", "The app checks at most 10 inboxes.")
              : t("Die App konnte die Zugangsdaten nicht speichern.", "The app could not store the sign-in."),
          );
      } else await bridge.unwatch(account.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      // Also after an error: a late answer (the question about
      // notifications stayed open) may have switched it on all the same.
      await load().catch(() => undefined);
      setBusy("");
    }
  };
  const when = (at: number) => new Date(at).toLocaleString(LOCALE_TAG, clockOptions({ dateStyle: "short", timeStyle: "short" }));
  const label = t("Neue Mails im Hintergrund prüfen (nur auf diesem Gerät)", "Check for new mail in the background (this device only)");
  const row = (account: MailAccount, text: string) => {
    const entry = watched.get(account.id);
    const problem = watchErrorKey(entry?.error);
    return (
      <label key={account.id} className="checkbox-label mail-check">
        <input type="checkbox" checked={!!entry} disabled={!!busy} onChange={(e) => void toggle(account, e.target.checked)} />
        <span>
          {text}
          {entry && (
            <>
              <br />
              <small className="muted">
                {problem === "auth"
                  ? t("Die Anmeldung beim Mailserver ist abgelaufen oder falsch. Öffne Mail, damit die App sie neu bekommt.", "The sign-in at the mail server ran out or is wrong. Open Mail so the app gets it again.")
                  : problem === "network"
                    ? t("Der Mailserver war bei der letzten Prüfung nicht erreichbar.", "The mail server could not be reached at the last check.")
                    : problem === "host"
                      ? t("Mailserver mit privater Adresse – nicht möglich", "Mail server with a private address – not possible")
                      : problem === "certificate"
                        ? t("Zertifikat des Mailservers abgelehnt", "The mail server's certificate was refused")
                        : problem
                          ? t("Die letzte Prüfung hat nicht geklappt.", "The last check did not work.")
                          : entry.checkedAt
                            ? t(`Zuletzt geprüft: ${when(entry.checkedAt)}`, `Last checked: ${when(entry.checkedAt)}`)
                            : t("Noch nicht geprüft.", "Not checked yet.")}
              </small>
            </>
          )}
        </span>
      </label>
    );
  };
  const accounts = snapshot.accounts;
  return (
    <div className="mail-switch-group" data-testid="mail-app-watch">
      {accounts.length === 1 ? (
        row(accounts[0], label)
      ) : (
        <>
          <p>{label}</p>
          {accounts.map((account) => row(account, accountLabel(account)))}
        </>
      )}
      {status.accounts.length > 0 && status.permission === "denied" && (
        <p className="muted">{t("Benachrichtigungen für Flowplan sind in den Systemeinstellungen aus: Die App prüft, zeigt aber nichts an.", "Notifications for Flowplan are off in the system settings: the app checks but shows nothing.")}</p>
      )}
      <p className="muted">
        {t(
          "Die App bekommt dafür die Zugangsdaten des Kontos und hält sie nur auf diesem Gerät – geschützt vom Gerät, aber ohne deine Mail-Passphrase und ohne Face ID. Sie fragt nur, ob Neues da ist, und zeigt Absender und Betreff; der Server sieht nichts davon. Wie oft, entscheidet das System: auf Android etwa alle 15 Minuten, auf dem iPhone seltener und nicht verlässlich.",
          "The app gets the account's sign-in for this and keeps it on this device only – protected by the device, but not by your mail passphrase or Face ID. It only asks whether there is something new and shows sender and subject; the server sees none of it. How often is up to the system: about every 15 minutes on Android, less often and not reliably on the iPhone.",
        )}
      </p>
      {accounts.some((account) => account.auth.kind === "oauth" && watched.has(account.id)) && (
        <p className="muted">{t("Eine Anmeldung mit Microsoft gilt etwa einen Tag. Öffne Mail zwischendurch, sonst ruht die Prüfung.", "A Microsoft sign-in lasts about a day. Open Mail now and then, or the check pauses.")}</p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
