"use client";
// "Konto hinzufügen" / "Konto bearbeiten" (docs/specs/mail.md, part 3): the
// address first; the servers come from the built-in table, Thunderbird's
// ISPDB (fetched by the browser) or a guess, and can be set by hand. Then a
// password (or app password) or OAuth with Google/Microsoft where the
// administrators set a client id. "Verbindung testen" signs in to IMAP and
// SMTP through the relay before anything is saved into the vault.
import { useId, useMemo, useState } from "react";
import { MicrosoftOutlookLogo, CheckCircle, Info } from "@phosphor-icons/react";
import { discoverSettings, ISPDB_ORIGIN, splitAddress, type MailSettings as Discovered } from "@/modules/mail/autoconfig";
import { newAccountId, parseAliases, SIGNATURE_HTML_MAX, SIGNATURE_MAX, validEmail, validHost, type MailAccount } from "@/modules/mail/mail-app/accounts";
import { htmlToText } from "@/modules/mail/mail-app/compose";
import { frameDocument } from "@/modules/mail/mail-app/content";
import { sanitizeMailHtml } from "@/modules/mail/sanitize";
import type { TokenSet } from "@/modules/mail/oauth";
import { useT } from "@/modules/i18n/ui/i18n";
import { PasswordInput } from "@/modules/ui/ui/password-input";
import { Select } from "@/modules/ui/ui/select";
import { Modal } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
import { mailErrorText, useMail, useMailContext } from "./use-mail";
import { signInWithProvider } from "./oauth-popup";

// Providers that file sent mail themselves: no second copy in "Gesendet".
const SAVES_SENT = /(^|\.)(gmail\.com|office365\.com|outlook\.com)$/i;

// Only Thunderbird's ISPDB is asked (it is in the page's connect-src while
// the mail client is on); a domain's own autoconfig host can't be listed
// ahead in the Content Security Policy, so it is skipped.
const actionFailed = (cause: unknown) => {
  console.warn("Mail: account dialog action failed", cause);
};

async function fetchIspdb(url: string): Promise<string | null> {
  if (!url.startsWith(`${ISPDB_ORIGIN}/`)) return null;
  const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
  return response.ok ? (await response.text()).slice(0, 200_000) : null;
}

type Form = {
  email: string;
  name: string;
  // One address per line.
  aliases: string;
  label: string;
  imapHost: string;
  imapUser: string;
  smtpHost: string;
  smtpPort: 465 | 587;
  smtpUser: string;
  password: string;
  signature: string;
  // "html": `signatureHtml` is the signature, `signature` its text.
  signatureFormat: "text" | "html";
  signatureHtml: string;
  signaturePlacement: "above" | "below";
  sentSavedByServer: boolean;
};

const formOf = (account: MailAccount | null, userName: string): Form =>
  account
    ? {
        email: account.email,
        name: account.name,
        aliases: account.aliases.join("\n"),
        label: account.label,
        imapHost: account.imap.host,
        imapUser: account.imap.user,
        smtpHost: account.smtp.host,
        smtpPort: account.smtp.port,
        smtpUser: account.smtp.user,
        password: "",
        signature: account.signature,
        signatureFormat: account.signatureHtml.trim() ? "html" : "text",
        signatureHtml: account.signatureHtml,
        signaturePlacement: account.signaturePlacement,
        sentSavedByServer: account.sentSavedByServer,
      }
    : {
        email: "",
        name: userName,
        aliases: "",
        label: "",
        imapHost: "",
        imapUser: "",
        smtpHost: "",
        smtpPort: 465,
        smtpUser: "",
        password: "",
        signature: "",
        signatureFormat: "text",
        signatureHtml: "",
        signaturePlacement: "above",
        sentSavedByServer: false,
      };

// An HTML signature as it is kept: sanitized (as a received mail, remote
// pictures allowed – they are one's own), and its text for the text part.
function htmlSignature(source: string) {
  const html = source.trim() ? sanitizeMailHtml(source, { allowRemote: true }).html.slice(0, SIGNATURE_HTML_MAX) : "";
  const text = html ? htmlToText(new DOMParser().parseFromString(html, "text/html")).slice(0, SIGNATURE_MAX) : "";
  return { html, text };
}

// The HTML signature in the dialog: sanitized, in a sandboxed frame.
function SignaturePreview({ html }: { html: string }) {
  const t = useT();
  const ctx = useMailContext();
  const doc = useMemo(() => {
    const clean = htmlSignature(html).html;
    const style = getComputedStyle(document.documentElement);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    return frameDocument(clean, { allowRemote: true, dark: ctx.dark, colors: { text: read("--text", "#222"), background: read("--bg", "#fff"), link: read("--blue", "#2563eb") } });
  }, [html, ctx.dark]);
  return <iframe className="mail-signature-preview" title={t("Vorschau der Signatur", "Signature preview")} sandbox="" referrerPolicy="no-referrer" srcDoc={doc} />;
}

export function AccountDialog({ account, onClose }: { account: MailAccount | null; onClose: () => void }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime } = useMail();
  const aliasHint = useId();
  const [form, setForm] = useState<Form>(() => formOf(account, ctx.userName));
  const [step, setStep] = useState<"address" | "details">(account ? "details" : "address");
  const [found, setFound] = useState<Discovered | null>(null);
  const [manual, setManual] = useState(!!account);
  const [oauth, setOauth] = useState<{ provider: "microsoft"; tokens: TokenSet } | null>(null);
  const [busy, setBusy] = useState<"" | "discover" | "test" | "oauth">("");
  const [error, setError] = useState("");
  const [failedTest, setFailedTest] = useState(false);
  const [tested, setTested] = useState(false);
  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setTested(false);
    setFailedTest(false);
  };
  const usesOauth = oauth !== null || (account?.auth.kind === "oauth" && !form.password);
  // Sign-in with the provider: Microsoft only (Gmail with an app password,
  // since Google wants a client secret for web clients).
  const oauthProvider: "microsoft" | null = found?.oauth === "microsoft" || account?.auth.kind === "oauth" ? "microsoft" : null;
  const oauthOffered = !!oauthProvider && !!ctx.boot.oauth.microsoft;
  const gmail = /^(gmail|googlemail)\.com$/i.test(splitAddress(form.email)?.domain ?? "");

  const discover = async () => {
    if (!validEmail(form.email)) return setError(t("Bitte eine gültige Mailadresse eingeben.", "Please enter a valid e-mail address."));
    setBusy("discover");
    setError("");
    try {
      const candidates = await discoverSettings(form.email.trim(), fetchIspdb);
      const best = candidates[0] ?? null;
      setFound(best);
      const imap = best?.imap[0],
        smtp = best?.smtp.find((s) => s.port === 465) ?? best?.smtp[0];
      set({
        imapHost: imap?.host ?? "",
        imapUser: imap?.username || form.email.trim(),
        smtpHost: smtp?.host ?? "",
        smtpPort: smtp?.port === 587 ? 587 : 465,
        smtpUser: smtp?.username || form.email.trim(),
        sentSavedByServer: SAVES_SENT.test(imap?.host ?? ""),
      });
      // Guessed servers are worth a look before testing.
      setManual(!best || best.source === "guess");
      setStep("details");
    } catch (err) {
      setError(mailErrorText(err, t));
    } finally {
      setBusy("");
    }
  };

  const build = (): MailAccount | null => {
    if (!validEmail(form.email)) {
      setError(t("Bitte eine gültige Mailadresse eingeben.", "Please enter a valid e-mail address."));
      return null;
    }
    if (!validHost(form.imapHost) || !validHost(form.smtpHost)) {
      setError(t("Bitte die Servernamen für IMAP und SMTP angeben.", "Please enter the server names for IMAP and SMTP."));
      return null;
    }
    const { aliases, invalid } = parseAliases(form.aliases, form.email);
    if (invalid.length) {
      setError(t(`Das ist keine Mailadresse: ${invalid.join(", ")}`, `This is not an e-mail address: ${invalid.join(", ")}`));
      return null;
    }
    let auth: MailAccount["auth"];
    if (oauth) auth = { kind: "oauth", provider: oauth.provider, refreshToken: oauth.tokens.refreshToken! };
    else if (form.password) auth = { kind: "password", password: form.password };
    else if (account) auth = account.auth;
    else {
      setError(t("Bitte das Passwort eingeben.", "Please enter the password."));
      return null;
    }
    return {
      id: account?.id ?? newAccountId(),
      email: form.email.trim(),
      name: form.name.trim(),
      aliases,
      label: form.label.trim(),
      imap: { host: form.imapHost.trim().toLowerCase(), port: 993, user: form.imapUser.trim() || form.email.trim() },
      smtp: { host: form.smtpHost.trim().toLowerCase(), port: form.smtpPort, user: form.smtpUser.trim() || form.email.trim() },
      auth,
      ...(form.signatureFormat === "html" && form.signatureHtml.trim()
        ? (({ html, text }) => ({ signature: text, signatureHtml: html }))(htmlSignature(form.signatureHtml))
        : { signature: form.signature.slice(0, SIGNATURE_MAX), signatureHtml: "" }),
      signaturePlacement: form.signaturePlacement,
      sentSavedByServer: form.sentSavedByServer,
    };
  };

  const save = async (skipTest: boolean) => {
    const next = build();
    if (!next) return;
    setBusy("test");
    setError("");
    try {
      if (oauth) runtime.rememberToken(next.id, oauth.tokens);
      if (!skipTest) await runtime.testAccount(next);
      setTested(true);
      await runtime.saveAccount(next);
      onClose();
      if (!account) ctx.navigate(`mail/${next.id}`);
    } catch (err) {
      setError(mailErrorText(err, t, ctx.boot));
      setFailedTest(!skipTest);
    } finally {
      setBusy("");
    }
  };

  const signIn = async () => {
    if (!oauthProvider) return;
    const clientId = ctx.boot.oauth.microsoft;
    if (!clientId) return;
    setBusy("oauth");
    setError("");
    try {
      setOauth({ provider: oauthProvider, tokens: await signInWithProvider(oauthProvider, clientId, form.email.trim()) });
      set({ password: "" });
    } catch (err) {
      setError(mailErrorText(err, t));
    } finally {
      setBusy("");
    }
  };

  const note = useMemo(() => {
    if (gmail)
      return t(
        "Für Gmail brauchst du ein App-Passwort: In deinem Google-Konto die Bestätigung in zwei Schritten einschalten, dann unter myaccount.google.com/apppasswords ein App-Passwort erstellen und hier eintragen. IMAP muss in den Gmail-Einstellungen an sein.",
        "Gmail needs an app password: switch on 2-Step Verification in your Google account, then create an app password at myaccount.google.com/apppasswords and enter it here. IMAP must be on in the Gmail settings.",
      );
    if (found?.note === "app-password")
      return t(
        "Dieser Anbieter verlangt für Mailprogramme meist ein App-Passwort. Du erstellst es in den Sicherheitseinstellungen deines Mailkontos.",
        "This provider usually needs an app password for mail programs. You create it in your mail account's security settings.",
      );
    if (found?.note === "enable-imap")
      return t("Bei diesem Anbieter musst du IMAP zuerst in den Einstellungen deines Mailkontos einschalten.", "With this provider you first have to switch on IMAP in your mail account's settings.");
    return "";
  }, [found, gmail, t]);
  const domain = splitAddress(form.email)?.domain ?? "";

  return (
    <Modal open onClose={onClose} title={account ? t("Konto bearbeiten", "Edit account") : t("Konto hinzufügen", "Add account")}>
      <form
        method="post"
        action="/api/auth/no-script"
        className="mail-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (step === "address") discover().catch(actionFailed);
          else save(false).catch(actionFailed);
        }}
      >
        <label>
          {t("Mailadresse", "E-mail address")}
          <input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} autoComplete="email" autoFocus={!account} required readOnly={!!account} />
        </label>
        {step === "address" ? (
          <>
            <p className="muted">
              {t(
                "Die Servereinstellungen werden in deinem Browser ermittelt. Dafür fragt er bei Bedarf die öffentliche Anbieterdatenbank von Thunderbird nach der Domain.",
                "The server settings are looked up in your browser. If needed, it asks Thunderbird's public provider database about the domain.",
              )}
            </p>
            {error && (
              <p className="form-error text-danger text-md wrap-anywhere" role="alert">
                {error}
              </p>
            )}
            <div className="mail-actions-row">
              <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
              <Button
                onClick={() => {
                  setManual(true);
                  setStep("details");
                }}
              >
                {t("Manuell einrichten", "Set up manually")}
              </Button>
              <Button type="submit" variant="primary" loading={busy === "discover"}>
                {t("Weiter", "Continue")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <label>
              {t("Dein Name (Absender)", "Your name (sender)")}
              <input value={form.name} onChange={(e) => set({ name: e.target.value })} autoComplete="name" maxLength={200} />
            </label>
            {found?.provider && !manual && (
              <p className="mail-found">
                <CheckCircle size={16} weight="fill" aria-hidden="true" />
                {t(`Einstellungen für ${found.provider} gefunden.`, `Settings for ${found.provider} found.`)}{" "}
                <button type="button" className="text-button" onClick={() => setManual(true)}>
                  {t("Anzeigen", "Show")}
                </button>
              </p>
            )}
            {manual && (
              <fieldset className="mail-servers">
                <legend>{t("Server", "Servers")}</legend>
                <label>
                  {t("IMAP-Server (Port 993, TLS)", "IMAP server (port 993, TLS)")}
                  <input value={form.imapHost} onChange={(e) => set({ imapHost: e.target.value })} placeholder={domain ? `imap.${domain}` : "imap.example.com"} spellCheck={false} autoCapitalize="off" required />
                </label>
                <label>
                  {t("IMAP-Benutzername", "IMAP user name")}
                  <input value={form.imapUser} onChange={(e) => set({ imapUser: e.target.value })} spellCheck={false} autoCapitalize="off" autoComplete="username" />
                </label>
                <div className="mail-form-pair">
                  <label>
                    {t("SMTP-Server", "SMTP server")}
                    <input value={form.smtpHost} onChange={(e) => set({ smtpHost: e.target.value })} placeholder={domain ? `smtp.${domain}` : "smtp.example.com"} spellCheck={false} autoCapitalize="off" required />
                  </label>
                  <label>
                    {t("Port", "Port")}
                    <Select value={String(form.smtpPort)} onChange={(e) => set({ smtpPort: e.target.value === "587" ? 587 : 465 })}>
                      <option value="465">{t("465 (TLS)", "465 (TLS)")}</option>
                      <option value="587">{t("587 (STARTTLS)", "587 (STARTTLS)")}</option>
                    </Select>
                  </label>
                </div>
                <label>
                  {t("SMTP-Benutzername", "SMTP user name")}
                  <input value={form.smtpUser} onChange={(e) => set({ smtpUser: e.target.value })} spellCheck={false} autoCapitalize="off" />
                </label>
                <label className="checkbox-label mail-check">
                  <input type="checkbox" checked={form.sentSavedByServer} onChange={(e) => set({ sentSavedByServer: e.target.checked })} />
                  {t("Der Anbieter legt gesendete Mails selbst ab (z. B. Gmail)", "The provider files sent mail itself (e.g. Gmail)")}
                </label>
              </fieldset>
            )}
            {oauthOffered && (
              <div className="mail-oauth">
                {oauth ? (
                  <p className="mail-found">
                    <CheckCircle size={16} weight="fill" aria-hidden="true" />
                    {t("Mit Microsoft angemeldet.", "Signed in with Microsoft.")}
                  </p>
                ) : (
                  <Button icon={<MicrosoftOutlookLogo size={16} />} onClick={() => {
                    signIn().catch(actionFailed);
                  }} loading={busy === "oauth"}>
                    {t("Mit Microsoft anmelden", "Sign in with Microsoft")}
                  </Button>
                )}
                {!oauth && <p className="muted">{t("Oder mit Passwort:", "Or with a password:")}</p>}
              </div>
            )}
            {!oauth && (
              <label>
                {account ? t("Passwort (leer lassen, um es zu behalten)", "Password (leave empty to keep it)") : t("Passwort oder App-Passwort", "Password or app password")}
                <PasswordInput value={form.password} onChange={(e) => set({ password: e.target.value })} autoComplete="current-password" required={!account && !usesOauth} />
              </label>
            )}
            {note && (
              <p className="mail-note">
                <Info size={16} aria-hidden="true" />
                {note}
              </p>
            )}
            {account && (
              <>
                <label>
                  {t("Eigener Name des Kontos", "Account label")}
                  <input value={form.label} onChange={(e) => set({ label: e.target.value })} maxLength={100} placeholder={form.email} />
                </label>
                <label>
                  {t("Weitere Absenderadressen (Aliase)", "More sender addresses (aliases)")}
                  <textarea value={form.aliases} onChange={(e) => set({ aliases: e.target.value })} rows={2} spellCheck={false} autoCapitalize="off" inputMode="email" placeholder={t("info@beispiel.de", "info@example.com")} aria-describedby={aliasHint} />
                </label>
                <p className="muted" id={aliasHint}>
                  {t("Eine pro Zeile. Sie müssen bei deinem Anbieter schon als Alias dieses Postfachs eingerichtet sein.", "One per line. Your provider must already have them as aliases of this mailbox.")}
                </p>
                <div className="mail-form-pair">
                  <label>
                    {t("Signatur als", "Signature as")}
                    <Select value={form.signatureFormat} onChange={(e) => set({ signatureFormat: e.target.value === "html" ? "html" : "text" })}>
                      <option value="text">{t("Text", "Text")}</option>
                      <option value="html">{t("HTML", "HTML")}</option>
                    </Select>
                  </label>
                  <label>
                    {t("Bei Antworten", "In replies")}
                    <Select value={form.signaturePlacement} onChange={(e) => set({ signaturePlacement: e.target.value === "below" ? "below" : "above" })}>
                      <option value="above">{t("Über dem Zitat", "Above the quote")}</option>
                      <option value="below">{t("Unter dem Zitat", "Below the quote")}</option>
                    </Select>
                  </label>
                </div>
                {form.signatureFormat === "text" ? (
                  <label>
                    {t("Signatur", "Signature")}
                    <textarea value={form.signature} onChange={(e) => set({ signature: e.target.value })} rows={3} maxLength={SIGNATURE_MAX} />
                  </label>
                ) : (
                  <>
                    <label>
                      {t("Signatur (HTML)", "Signature (HTML)")}
                      <textarea
                        className="mail-signature-source"
                        value={form.signatureHtml}
                        onChange={(e) => set({ signatureHtml: e.target.value })}
                        rows={4}
                        maxLength={SIGNATURE_HTML_MAX}
                        spellCheck={false}
                        placeholder="<b>Anna Beispiel</b><br>Beispiel GmbH"
                      />
                    </label>
                    {form.signatureHtml.trim() && <SignaturePreview html={form.signatureHtml} />}
                  </>
                )}
              </>
            )}
            <p className="muted">
              {t(
                "Passwort und Anmeldung werden nur verschlüsselt in deinem Mail-Tresor gespeichert. Die Verbindung zum Mailserver läuft verschlüsselt über K-Note, das sie nicht lesen kann.",
                "The password and sign-in are stored only encrypted in your mail vault. The connection to the mail server runs encrypted through K-Note, which can't read it.",
              )}
            </p>
            {error && (
              <p className="form-error text-danger text-md wrap-anywhere" role="alert">
                {error}
              </p>
            )}
            {tested && <p className="mail-found">{t("Verbindung klappt.", "Connection works.")}</p>}
            <div className="mail-actions-row">
              <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
              {failedTest && <Button onClick={() => {
                    save(true).catch(actionFailed);
                  }}>{t("Trotzdem speichern", "Save anyway")}</Button>}
              <Button type="submit" variant="primary" loading={busy === "test"}>
                {t("Verbindung testen und speichern", "Test connection and save")}
              </Button>
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}
