"use client";
// Mail settings: "Auf dem Server nach neuen Mails sehen" per account, and
// under it "Anhänge auf dem Server speichern" (#1981, ./server-fetch.ts).
// Both off until switched on; says what the server can read then, and how a
// check went. Shared mailboxes and Microsoft's sign-in are not offered.
import { useState } from "react";
import { accountLabel, type MailAccount } from "@/lib/mail-app/accounts";
import type { MailFetchStatus } from "@/lib/mail-fetch";
import { useT } from "../i18n";
import { fetchable, setServerAttachments, setServerFetch, useServerFetch } from "./server-fetch";

type T = (de: string, en: string) => string;
function stateText({ state }: MailFetchStatus, t: T): string {
  if (state === "auth") return t("Pausiert: Der Mailserver hat die Anmeldung abgelehnt. Ändere das Passwort im Konto, dann geht es weiter.", "Paused: the mail server refused the sign-in. Change the password in the account and it goes on.");
  if (state === "tls") return t("Das Zertifikat des Mailservers wurde abgelehnt. Der Server versucht es später erneut.", "The mail server's certificate was refused. The server tries again later.");
  if (state === "host") return t("Der Flowplan-Server darf sich mit diesem Mailserver nicht verbinden.", "The Flowplan server may not connect to this mail server.");
  if (state === "network") return t("Der Mailserver war zuletzt nicht erreichbar. Der Server versucht es später erneut.", "The mail server could not be reached last time. The server tries again later.");
  return "";
}
function noteText({ note }: MailFetchStatus, t: T): string {
  if (note === "storage") return t("Dein Speicher ist voll. Neue Anhänge warten, bis wieder Platz ist.", "Your storage is full. New attachments wait until there is room again.");
  if (note === "target") return t("Der Ordner ist gerade nicht erreichbar, etwa weil du im Arbeitsbereich nichts mehr hinzufügen darfst. Neue Anhänge warten.", "The folder cannot be reached right now, for example because you may no longer add anything to the workspace. New attachments wait.");
  if (note === "size") return t("Mindestens ein Anhang war zu groß und wurde nicht gespeichert.", "At least one attachment was too large and was not saved.");
  if (note === "failed") return t("Mindestens ein Anhang ließ sich nicht speichern.", "At least one attachment could not be saved.");
  return "";
}

export function ServerFetchSection({ accounts, workspaceId }: { accounts: MailAccount[]; workspaceId: string }) {
  const t = useT();
  const status = useServerFetch();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const offered = accounts.filter(fetchable);
  if (!offered.length) return null;
  const run = async (account: MailAccount, work: () => Promise<unknown>) => {
    setBusy(account.id);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message || t("Das hat nicht geklappt. Bitte versuch es noch einmal.", "That did not work. Please try again."));
    } finally {
      setBusy("");
    }
  };
  const label = t("Auf dem Server nach neuen Mails sehen", "Check for new mail on the server");
  const row = (account: MailAccount, text: string) => {
    const entry = status?.find((a) => a.accountId === account.id);
    const waiting = busy === account.id || !status;
    const problem = entry && [stateText(entry, t), noteText(entry, t)].filter(Boolean).join(" ");
    return (
      <div key={account.id} className="mail-server-fetch-account">
        <label className="checkbox-label mail-check">
          <input type="checkbox" checked={!!entry} disabled={waiting} onChange={(e) => void run(account, () => setServerFetch(account, e.target.checked))} />
          {text}
        </label>
        {entry && (
          <label className="checkbox-label mail-check mail-check-under">
            <input type="checkbox" checked={entry.attachments} disabled={waiting} onChange={(e) => void run(account, () => setServerAttachments(account, e.target.checked, workspaceId))} />
            <span>
              {t("Anhänge auf dem Server speichern", "Save attachments on the server")}
              {entry.folder && <span className="muted"> · {t(`Ordner „${entry.folder.title}“`, `Folder “${entry.folder.title}”`)}</span>}
            </span>
          </label>
        )}
        {problem && (
          <p className="mail-warning" role="status">
            {problem}
          </p>
        )}
      </div>
    );
  };
  return (
    <div className="mail-desktop-watch" data-testid="mail-server-fetch">
      {offered.length === 1 && accounts.length === 1 ? (
        row(offered[0], label)
      ) : (
        <>
          <p>{label}</p>
          {offered.map((account) => row(account, accountLabel(account)))}
        </>
      )}
      <p className="muted">
        {t(
          "Dafür bekommt der Server die Anmeldung dieses Kontos. Er und wer ihn betreibt können das Postfach dann lesen. Er sieht alle paar Minuten nach und zeigt die Zahl der ungelesenen Mails auch, solange Mail gesperrt ist.",
          "For this, the server gets this account's sign-in. The server and whoever runs it can then read the mailbox. It checks every few minutes and shows the number of unread mails even while mail is locked.",
        )}
        {status?.some((a) => offered.some((o) => o.id === a.accountId)) && (
          <>
            {" "}
            {t(
              "Gespeicherte Anhänge neuer Mails liegen in einem Ordner in deinem privaten Bereich und zählen zu deinem Speicher.",
              "Saved attachments of new mail are in a folder in your private space and count towards your storage.",
            )}
          </>
        )}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
