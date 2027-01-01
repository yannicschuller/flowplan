"use client";
// The React side of the mail runtime (./runtime.ts): its snapshot, the
// context the workspace hands in, and what an error says to people.
import { createContext, useContext, useSyncExternalStore } from "react";
import type { MailClientBoot } from "@/lib/mail-client-config";
import { DecryptError } from "@/lib/mail-vault";
import { ImapError } from "@/lib/mail/imap";
import { SmtpError } from "@/lib/mail/smtp";
import { OAuthError } from "@/lib/mail/oauth";
import { RelayError } from "@/lib/mail/transport";
import { mailRuntime, type MailRuntime } from "./runtime";

// What the workspace hands the mail client: who is signed in, where things
// can go (tasks, pages, records) and how to navigate.
export type MailContext = {
  boot: MailClientBoot;
  userId: string;
  userName: string;
  workspaceId: string;
  // People of the workspace, for the address suggestions.
  members: { name: string; email: string }[];
  // Spaces the person may create pages in, databases they may write to.
  spaces: { id: string; name: string }[];
  databases: { id: string; title: string }[];
  // Documents the person may write to, for "In Seite einfügen …".
  pages: () => { id: string; title: string; spaceId: string }[];
  phone: boolean;
  dark: boolean;
  navigate: (hash: string) => void;
  openPage: (pageId: string, rowId?: string | null) => void;
  notifyError: (message: string) => void;
};

export const MailCtx = createContext<MailContext | null>(null);
export function useMailContext(): MailContext {
  const ctx = useContext(MailCtx);
  if (!ctx) throw new Error("MailCtx missing");
  return ctx;
}

export function useMailRuntime(): MailRuntime {
  const ctx = useMailContext();
  return mailRuntime(ctx.boot, ctx.userId);
}

export function useMail() {
  const runtime = useMailRuntime();
  const snapshot = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot, runtime.getSnapshot);
  return { runtime, snapshot };
}

type T = (de: string, en: string) => string;

// One sentence for a failure of the mail client, without the server's or
// the mail server's raw text where that could carry content.
export function mailErrorText(error: unknown, t: T, boot?: Pick<MailClientBoot, "connections" | "dailyMb">): string {
  if (error instanceof DecryptError) return t("Passphrase oder Schlüssel stimmt nicht.", "The passphrase or key is wrong.");
  if (error instanceof RelayError) {
    switch (error.code) {
      case "port_not_allowed":
        return t("Nur die Ports 993 (IMAP), 465 und 587 (SMTP) sind erlaubt.", "Only the ports 993 (IMAP), 465 and 587 (SMTP) are allowed.");
      case "host_invalid":
      case "invalid_host":
        return t("Das ist kein gültiger Servername.", "This is not a valid server name.");
      case "host_denied":
        return t("Die Administration erlaubt diesen Mailserver nicht.", "The administrators do not allow this mail server.");
      case "address_blocked":
        return t("Dieser Mailserver liegt in einem privaten Netz und ist nicht erreichbar.", "This mail server is in a private network and can't be reached.");
      case "dns_failed":
        return t("Den Servernamen gibt es nicht.", "The server name could not be found.");
      case "connect_failed":
      case "connect_timeout":
        return t("Der Mailserver antwortet nicht.", "The mail server does not answer.");
      case "limit_connections":
        return boot
          ? t(`Zu viele Mailverbindungen gleichzeitig (höchstens ${boot.connections}).`, `Too many mail connections at once (at most ${boot.connections}).`)
          : t("Zu viele Mailverbindungen gleichzeitig.", "Too many mail connections at once.");
      case "limit_bytes":
        return boot && boot.dailyMb
          ? t(`Die tägliche Datenmenge für Mail (${boot.dailyMb} MB) ist aufgebraucht.`, `The daily mail transfer (${boot.dailyMb} MB) is used up.`)
          : t("Die tägliche Datenmenge für Mail ist aufgebraucht.", "The daily mail transfer is used up.");
      case "unsupported":
        return t("Dieser Browser kann keine Mailverbindung aufbauen.", "This browser can't open a mail connection.");
      default:
        return t("Die Verbindung zum Mailserver ist abgebrochen.", "The connection to the mail server broke off.");
    }
  }
  if (error instanceof Error && error.name === "TlsError")
    return /handshake|TLS failed|alert/i.test(error.message)
      ? t("Sichere Verbindung fehlgeschlagen. Der Server muss TLS 1.3 können.", "Secure connection failed. The server must support TLS 1.3.")
      : t("Das Zertifikat des Servers passt nicht oder ist nicht vertrauenswürdig.", "The server's certificate does not match or is not trusted.");
  if (error instanceof ImapError) {
    if (error.authFailed) return t("Anmeldung abgelehnt. Prüfe Benutzername und Passwort (bei manchen Anbietern ein App-Passwort).", "Sign-in refused. Check user name and password (some providers need an app password).");
    if (error.status === "TIMEOUT") return t("Der Mailserver antwortet nicht rechtzeitig.", "The mail server did not answer in time.");
    if (error.status === "CLOSED" || error.status === "BYE") return t("Die Verbindung zum Mailserver ist abgebrochen.", "The connection to the mail server broke off.");
    return t("Der Mailserver hat den Befehl abgelehnt.", "The mail server refused the command.");
  }
  if (error instanceof SmtpError) {
    switch (error.kind) {
      case "auth":
        return t("Anmeldung zum Senden abgelehnt. Prüfe Benutzername und Passwort.", "Sign-in for sending refused. Check user name and password.");
      case "recipient":
        return t("Der Server hat Empfänger abgelehnt.", "The server refused recipients.");
      case "sender":
        return t("Der Server erlaubt diesen Absender nicht.", "The server does not allow this sender.");
      case "size":
        return t("Die Mail ist für den Server zu groß.", "The mail is too large for the server.");
      case "tls":
        return t("Der Server bietet kein sicheres Senden an.", "The server does not offer secure sending.");
      case "temporary":
        return t("Der Server kann gerade nicht senden. Später erneut versuchen.", "The server can't send right now. Try again later.");
      default:
        return t("Senden fehlgeschlagen.", "Sending failed.");
    }
  }
  if (error instanceof Error && error.message === "no-drafts") return t("Dieses Konto hat keinen Entwürfe-Ordner.", "This account has no Drafts folder.");
  if (error instanceof OAuthError) return t("Die Anmeldung beim Anbieter ist fehlgeschlagen oder abgelaufen. Bitte erneut anmelden.", "Signing in with the provider failed or expired. Sign in again.");
  // Face ID in the app (lib/app-biometric.ts, runtime.unlockWithApp).
  if (error instanceof Error && error.message === "cancelled") return t("Abgebrochen.", "Cancelled.");
  if (error instanceof Error && error.message === "app-key-missing")
    return t("Die Biometrie dieses Geräts hat sich geändert. Entsperre mit der Passphrase und richte es neu ein.", "This device's biometrics changed. Unlock with the passphrase and set it up again.");
  if (error instanceof Error && error.message === "app-key-revoked")
    return t("Diese App wurde aus dem Mail-Tresor entfernt. Entsperre mit der Passphrase.", "This app was removed from the mail vault. Unlock with the passphrase.");
  if (error instanceof Error && (error.message === "app-key-failed" || error.message === "app-unavailable"))
    return t("Das Entsperren mit Biometrie hat nicht geklappt.", "Unlocking with biometrics did not work.");
  if (error instanceof Error && error.message === "prf-unsupported")
    return t("Dieser Passkey kann den Tresor nicht öffnen (keine PRF-Unterstützung).", "This passkey can't open the vault (no PRF support).");
  const status = (error as { status?: number })?.status;
  if (status === 429) return t("Zu viele Änderungen in kurzer Zeit. Bitte gleich erneut versuchen.", "Too many changes in a short time. Try again shortly.");
  if (status === 413) return t("Der Mail-Tresor ist zu groß.", "The mail vault is too large.");
  if (error instanceof Error && error.name === "NotAllowedError") return t("Abgebrochen.", "Cancelled.");
  return t("Das hat nicht geklappt. Bitte erneut versuchen.", "That didn't work. Please try again.");
}
