"use client";
// "Mail-Einstellungen" (docs/specs/mail.md, part 3): reading and sending
// (open = read, undo time, notifications, conversations), writing (text
// snippets, the contacts database; their editors load with the dialog,
// ./compose-helpers.tsx), in the desktop app new mail while Flowplan is
// closed (per account, "Desktop watch"), the lock (after how
// long, passkeys), the passphrase and recovery key, images allowed per
// sender, and deleting the vault.
import { lazy, Suspense, useState } from "react";
import { loadView } from "../load-view";
import { Fingerprint, Funnel, Key, LockSimple, Trash } from "@phosphor-icons/react";
import { MAIL_PASSPHRASE_MIN } from "@/lib/mail-vault";
import { invalid } from "@/lib/field-error";
import { UNDO_CHOICES } from "@/lib/mail-app/accounts";
import { AUTO_LOCK_CHOICES, saveDevicePrefs, type DevicePrefs } from "@/lib/mail-app/prefs";
import { useT } from "../i18n";
import { PasswordInput } from "../password-input";
import { Select } from "../select";
import { Modal } from "../ui";
import { confirmDanger } from "../confirm-dialog";
import { showUndo } from "../toast";
import { Button } from "../ui-kit";
import { mailErrorText, useMail, useMailContext } from "./use-mail";
import { RecoveryKeyBox, StrengthMeter } from "./vault-screens";
import { passkeysPossible, type MailRuntime } from "./runtime";
import { appDeviceLabel, useBiometricDevice } from "../app-unlock";
import { devicePrefs, setDevicePrefs } from "./background";
import { setAccountWatch, useDesktopWatch } from "./desktop-watch";
import { desktopKind, desktopMailWatch, type MailWatchState } from "@/lib/mail-desktop-watch";
import { accountLabel, type MailAccount, type MailSettings } from "@/lib/mail-app/accounts";
import { AppWatchSettings } from "./app-watch";
import { ServerFetchSection } from "./server-fetch-settings";

const SnippetsEditor = lazy(() => loadView(() => import("./compose-helpers").then((m) => ({ default: m.SnippetsEditor }))));
const ContactsSetting = lazy(() => loadView(() => import("./compose-helpers").then((m) => ({ default: m.ContactsSetting }))));

// `focus: "passkey"`: opened from the lock screen's hint, at the passkey
// button (components/mail/passkey-offer.tsx).
export function MailSettingsDialog({ onClose, onPrefs, focus, onRules }: { onClose: () => void; onPrefs: (prefs: DevicePrefs) => void; focus?: "passkey"; onRules?: () => void }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [prefs, setPrefs] = useState(() => devicePrefs(ctx.userId));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [passphrase, setPassphrase] = useState({ open: false, value: "", repeat: "" });
  const [differ, setDiffer] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState("");
  // What was just changed shows at once, not only after the vault is saved;
  // a second change made meanwhile builds on the first.
  const [pending, setPending] = useState<Partial<MailSettings>>({});
  const settings = { ...snapshot.settings, ...pending };
  // Face ID, Touch ID or the fingerprint in the iPhone, iPad and Android
  // app (lib/app-biometric.ts): set up here, listed below with the other
  // apps that unlock; removing one revokes it.
  const [deviceVersion, setDeviceVersion] = useState(0);
  const device = useBiometricDevice("mail", true, deviceVersion);
  const thisApp = runtime.appDeviceId;
  const appHere = !!device && device.slots.includes("mail") && snapshot.devices.some((d) => d.id === thisApp);
  const run = async (name: string, work: () => Promise<unknown>) => {
    setBusy(name);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(mailErrorText(e, t));
    } finally {
      setBusy("");
    }
  };
  const change = async (name: string, patch: Partial<MailSettings>) => {
    setPending((p) => ({ ...p, ...patch }));
    await run(name, () => runtime.updateSettings(patch));
    setPending((p) => Object.fromEntries(Object.entries(p).filter(([key, value]) => !(key in patch) || patch[key as keyof MailSettings] !== value)));
  };
  const clearSenders = () =>
    run("senders", async () => {
      const before = settings.remoteSenders;
      await runtime.updateSettings({ remoteSenders: [] });
      // Joined with those allowed since.
      showUndo(t("Liste geleert.", "List cleared."), () => runtime.updateSettings({ remoteSenders: [...new Set([...before, ...runtime.getSnapshot().settings.remoteSenders])] }).catch((e) => ctx.notifyError(mailErrorText(e, t))));
    });
  const removePasskeys = async () => {
    const n = snapshot.passkeys.length;
    const ask = n === 1 ? t("1 Passkey entfernen? Er entsperrt Mail danach nicht mehr.", "Remove 1 passkey? It will no longer unlock Mail.") : t(`${n} Passkeys entfernen? Sie entsperren Mail danach nicht mehr.`, `Remove ${n} passkeys? They will no longer unlock Mail.`);
    if (await confirmDanger(ask, t("Entfernen", "Remove"))) await run("passkeys", () => runtime.removePasskeys());
  };
  const removeDevice = async (d: { id: string; label: string }) => {
    const name = d.label || t("App", "App");
    if (!(await confirmDanger(t(`„${name}“ entfernen? Die App entsperrt Mail danach nicht mehr mit Biometrie.`, `Remove “${name}”? The app will no longer unlock Mail with biometrics.`), t("Entfernen", "Remove")))) return;
    await run(`app-${d.id}`, async () => {
      await runtime.removeAppDevice(d.id);
      setDeviceVersion((v) => v + 1);
    });
  };
  const renewRecovery = async () => {
    const ask = t("Neuen Wiederherstellungsschlüssel erstellen? Der bisherige gilt danach nicht mehr.", "Create a new recovery key? The previous one will no longer work.");
    if (await confirmDanger(ask, t("Neu erstellen", "Create new"))) await run("recovery", async () => setRecoveryKey(await runtime.renewRecovery()));
  };
  const changePrefs = (patch: Partial<DevicePrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    setDevicePrefs(next);
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {}
    saveDevicePrefs(storage, ctx.userId, next);
    onPrefs(next);
  };
  const minutesLabel = (m: number) => (m === 0 ? t("Nur beim Neuladen", "Only on reload") : m < 60 ? t(`Nach ${m} Minuten`, `After ${m} minutes`) : m === 60 ? t("Nach 1 Stunde", "After 1 hour") : t(`Nach ${m / 60} Stunden`, `After ${m / 60} hours`));
  return (
    <Modal
      open
      onClose={onClose}
      title={t("Mail-Einstellungen", "Mail settings")}
      onOpenAutoFocus={
        focus === "passkey"
          ? (event) => {
              const button = document.querySelector<HTMLButtonElement>("[data-mail-passkey-add]");
              if (!button) return;
              event.preventDefault();
              button.focus();
              button.scrollIntoView?.({ block: "center" });
            }
          : undefined
      }
    >
      <div className="mail-form mail-settings">
        <h3>{t("Lesen und Senden", "Reading and sending")}</h3>
        <label className="checkbox-label mail-check">
          <input type="checkbox" checked={settings.markReadOnOpen} onChange={(e) => void change("read", { markReadOnOpen: e.target.checked })} />
          {t("Geöffnete Mails als gelesen markieren", "Mark opened mails as read")}
        </label>
        <label className="checkbox-label mail-check">
          <input type="checkbox" checked={prefs.threads} onChange={(e) => changePrefs({ threads: e.target.checked })} />
          {t("Als Unterhaltungen anzeigen", "Show as conversations")}
        </label>
        <label>
          {t("Senden rückgängig machen", "Undo send")}
          <Select value={String(settings.undoSeconds)} onChange={(e) => void change("undo", { undoSeconds: Number(e.target.value) })}>
            {UNDO_CHOICES.map((s) => (
              <option key={s} value={s}>
                {s === 0 ? t("Sofort senden", "Send at once") : t(`${s} Sekunden`, `${s} seconds`)}
              </option>
            ))}
          </Select>
        </label>
        <div className="mail-switch-group">
          <label className="checkbox-label mail-check">
            <input
              type="checkbox"
              checked={settings.notify}
              onChange={(e) => {
                const on = e.target.checked;
                void run("notify", async () => {
                  if (on && typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission();
                  if (on && (typeof Notification === "undefined" || Notification.permission !== "granted"))
                    throw new Error(t("Der Browser erlaubt keine Benachrichtigungen für Flowplan.", "The browser does not allow notifications for Flowplan."));
                  await runtime.updateSettings({ notify: on });
                }).then(() => undefined);
              }}
            />
            {t("Neue Mails melden, solange Flowplan offen ist", "Announce new mail while Flowplan is open")}
          </label>
          <p className="muted">{t("Absender und Betreff stellt dein Browser zusammen; nichts davon geht an den Server.", "Your browser puts sender and subject together; none of it goes to the server.")}</p>
        </div>
        {desktopMailWatch() && <DesktopWatchSection runtime={runtime} accounts={snapshot.accounts} />}
        <AppWatchSettings />
        {runtime.boot.fetch && <ServerFetchSection accounts={snapshot.accounts.filter((a) => !snapshot.shares[a.id])} workspaceId={ctx.workspaceId} />}
        <SiteIconsSection allowed={ctx.boot.icons} accounts={snapshot.accounts} on={settings.iconAccounts} onChange={(iconAccounts) => void change("icons", { iconAccounts })} />
        {settings.remoteSenders.length > 0 && (
          <p>
            {settings.remoteSenders.length === 1 ? t("Bilder werden immer geladen für 1 Absender.", "Images always load for 1 sender.") : t(`Bilder werden immer geladen für ${settings.remoteSenders.length} Absender.`, `Images always load for ${settings.remoteSenders.length} senders.`)}{" "}
            <button type="button" className="text-button" onClick={() => void clearSenders()}>
              {t("Liste leeren", "Clear the list")}
            </button>
          </p>
        )}

        <h3>{t("Schreiben", "Writing")}</h3>
        <Suspense fallback={<p className="muted">{t("Wird geladen …", "Loading …")}</p>}>
          <p className="muted mail-setting-note">
            {t("Textbausteine fügst du beim Schreiben mit „/“ und ihrem Namen ein. Sie liegen verschlüsselt in deinem Mail-Tresor.", "Insert text snippets while writing with “/” and their name. They are kept encrypted in your mail vault.")}
          </p>
          <SnippetsEditor />
          <ContactsSetting />
        </Suspense>
        {onRules && (
          <>
            <h3>{t("Ordnen", "Organising")}</h3>
            <p className="muted">
              {snapshot.organise.rules.length === 1
                ? t("1 Filterregel für neue Mails im Posteingang.", "1 filter rule for new mail in the inbox.")
                : t(`${snapshot.organise.rules.length} Filterregeln für neue Mails im Posteingang.`, `${snapshot.organise.rules.length} filter rules for new mail in the inbox.`)}
            </p>
            <div className="mail-actions-row">
              <Button icon={<Funnel size={16} />} onClick={onRules}>
                {t("Filterregeln …", "Filter rules …")}
              </Button>
            </div>
          </>
        )}

        <h3>{t("Sperre und Schlüssel", "Lock and keys")}</h3>
        <label>
          {t("Automatisch sperren", "Lock automatically")}
          <Select value={String(prefs.autoLockMinutes)} onChange={(e) => changePrefs({ autoLockMinutes: Number(e.target.value) })}>
            {AUTO_LOCK_CHOICES.map((m) => (
              <option key={m} value={m}>
                {minutesLabel(m)}
              </option>
            ))}
          </Select>
        </label>
        <div className="mail-actions-row">
          <Button icon={<LockSimple size={16} />} onClick={() => runtime.lock()}>
            {t("Jetzt sperren", "Lock now")}
          </Button>
          {passkeysPossible() && (
            <Button data-mail-passkey-add="" icon={<Fingerprint size={16} />} loading={busy === "passkey"} onClick={() => void run("passkey", () => runtime.addPasskey(`${ctx.userName} · Flowplan Mail`))}>
              {t("Passkey zum Entsperren hinzufügen", "Add a passkey to unlock")}
            </Button>
          )}
          {snapshot.passkeys.length > 0 && (
            <Button variant="ghost" loading={busy === "passkeys"} onClick={() => void removePasskeys()}>
              {t(`Passkeys entfernen (${snapshot.passkeys.length})`, `Remove passkeys (${snapshot.passkeys.length})`)}
            </Button>
          )}
          {device && !appHere && (
            <Button
              icon={<Fingerprint size={16} />}
              loading={busy === "app"}
              onClick={() =>
                void run("app", async () => {
                  await runtime.addAppDevice(appDeviceLabel());
                  setDeviceVersion((v) => v + 1);
                })
              }
            >
              {t(`In dieser App mit ${device.name} entsperren`, `Unlock with ${device.name} in this app`)}
            </Button>
          )}
        </div>
        {snapshot.devices.length > 0 && (
          <ul className="mail-app-devices" aria-label={t("Apps, die mit Biometrie entsperren", "Apps that unlock with biometrics")}>
            {snapshot.devices.map((d) => (
              <li key={d.id}>
                <span>
                  {d.label || t("App", "App")}
                  {d.id === thisApp && device ? ` · ${t("dieses Gerät", "this device")}` : ""}
                </span>
                <Button variant="ghost" aria-label={`${t("Entfernen", "Remove")}: ${d.label || t("App", "App")}`} loading={busy === `app-${d.id}`} onClick={() => void removeDevice(d)}>
                  {t("Entfernen", "Remove")}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {!passphrase.open ? (
          <div className="mail-actions-row">
            <Button icon={<Key size={16} />} onClick={() => setPassphrase({ open: true, value: "", repeat: "" })}>
              {t("Passphrase ändern", "Change passphrase")}
            </Button>
            <Button loading={busy === "recovery"} onClick={() => void renewRecovery()}>
              {t("Neuer Wiederherstellungsschlüssel", "New recovery key")}
            </Button>
          </div>
        ) : (
          <form
            method="post"
            action="/api/auth/no-script"
            className="mail-form"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              setDiffer(false);
              if (passphrase.value.length < MAIL_PASSPHRASE_MIN) return setError(t(`Die Passphrase braucht mindestens ${MAIL_PASSPHRASE_MIN} Zeichen.`, `The passphrase needs at least ${MAIL_PASSPHRASE_MIN} characters.`));
              if (passphrase.value !== passphrase.repeat) {
                setDiffer(true);
                form.querySelector<HTMLInputElement>('[name="repeat"]')?.focus();
                return setError(t("Die Passphrasen stimmen nicht überein.", "The passphrases do not match."));
              }
              void run("passphrase", async () => {
                await runtime.changePassphrase(passphrase.value);
                setPassphrase({ open: false, value: "", repeat: "" });
              });
            }}
          >
            <label>
              {t("Neue Mail-Passphrase", "New mail passphrase")}
              <PasswordInput autoComplete="new-password" value={passphrase.value} onChange={(e) => setPassphrase({ ...passphrase, value: e.target.value })} required autoFocus />
            </label>
            <StrengthMeter passphrase={passphrase.value} />
            <label>
              {t("Passphrase wiederholen", "Repeat passphrase")}
              <PasswordInput name="repeat" {...invalid("mail-vault-error", differ)} autoComplete="new-password" value={passphrase.repeat} onChange={(e) => setPassphrase({ ...passphrase, repeat: e.target.value })} required />
            </label>
            <div className="mail-actions-row">
              <Button onClick={() => (setPassphrase({ open: false, value: "", repeat: "" }), setDiffer(false), setError(""))}>{t("Abbrechen", "Cancel")}</Button>
              <Button type="submit" variant="primary" loading={busy === "passphrase"}>
                {t("Passphrase speichern", "Save passphrase")}
              </Button>
            </div>
          </form>
        )}
        {recoveryKey && (
          <>
            <p>{t("Dein neuer Wiederherstellungsschlüssel – der bisherige gilt nicht mehr:", "Your new recovery key – the previous one no longer works:")}</p>
            <RecoveryKeyBox recoveryKey={recoveryKey} />
          </>
        )}
        {error && (
          <p id="mail-vault-error" className="form-error" role="alert">
            {error}
          </p>
        )}
        <h3>{t("Tresor löschen", "Delete the vault")}</h3>
        <p className="muted">
          {t(
            "Löscht die Zugangsdaten aller Konten und den Zwischenspeicher auf diesem Gerät. Deine Mails beim Anbieter bleiben.",
            "Deletes the sign-in data of all accounts and the cache on this device. Your mail at the provider stays.",
          )}
        </p>
        <div className="mail-actions-row">
          <Button
            variant="danger"
            icon={<Trash size={16} />}
            loading={busy === "reset"}
            onClick={async () => {
              if (!(await confirmDanger(t("Mail-Tresor endgültig löschen?", "Delete the mail vault for good?"), t("Löschen", "Delete")))) return;
              void run("reset", async () => {
                await runtime.reset();
                onClose();
              });
            }}
          >
            {t("Tresor löschen", "Delete vault")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

type T = (de: string, en: string) => string;
// How a watched account is doing in the desktop app, in a few words.
function watchStateText(state: MailWatchState | string, t: T): string {
  if (state === "watching") return t("aktiv", "active");
  if (state === "auth") return t("Anmeldung abgelehnt – Passwort im Konto ändern oder neu anmelden", "Sign-in refused – change the password in the account or sign in again");
  if (state === "tls") return t("Zertifikat des Mailservers abgelehnt", "The mail server's certificate was refused");
  if (state === "host") return t("Mailserver mit privater Adresse – nicht möglich", "Mail server with a private address – not possible");
  return t("wartet auf Verbindung", "waiting for a connection");
}
function watchErrorText(error: string | undefined, t: T): string {
  if (error === "no-keystore")
    return t(
      "Dieser Computer hat keinen Schlüsselspeicher für die App (unter Linux etwa ohne Secret Service). Unverschlüsselt bewahrt sie keine Anmeldung auf.",
      "This computer has no key store for the app (on Linux, for example, without the Secret Service). The app keeps no sign-in unencrypted.",
    );
  if (error === "oauth-off") return t("Die Anmeldung mit Microsoft ist auf dieser Instanz aus.", "Signing in with Microsoft is off on this instance.");
  if (error === "host") return t("Mailserver mit privater Adresse – nicht möglich.", "Mail server with a private address – not possible.");
  return t("Die Desktop-App hat das Konto nicht übernommen.", "The desktop app did not take the account.");
}

// "Neue Mails auch melden, wenn Flowplan geschlossen ist" (desktop app only,
// lib/mail-desktop-watch.ts): one switch per account; switched on, the
// account's sign-in goes to the app on this computer, never to the server.
// Website icons beside the messages (#1903), per account and off until
// switched on: says what the server and the websites learn.
// `allowed`: not switched off for the whole instance (#1995); the person's choice stays.
function SiteIconsSection({ allowed, accounts, on, onChange }: { allowed: boolean; accounts: MailAccount[]; on: string[]; onChange: (accounts: string[]) => void }) {
  const t = useT();
  if (!accounts.length) return null;
  const label = t("Website-Symbole neben den Mails zeigen", "Show website icons beside messages");
  const row = (account: MailAccount, text: string) => (
    <label key={account.id} className="checkbox-label mail-check">
      <input type="checkbox" disabled={!allowed} aria-describedby="mail-site-icons-hint" checked={allowed && on.includes(account.id)} onChange={(e) => onChange(e.target.checked ? [...on, account.id] : on.filter((id) => id !== account.id))} />
      {text}
    </label>
  );
  return (
    <div className="mail-switch-group" data-testid="mail-site-icons">
      {accounts.length === 1 ? (
        row(accounts[0], label)
      ) : (
        <>
          <p>{label}</p>
          {accounts.map((account) => row(account, accountLabel(account)))}
        </>
      )}
      <p className="muted" id="mail-site-icons-hint">
        {allowed
          ? t(
              "Dein Flowplan-Server fragt dafür die Website des Absenders (in „Gesendet“: des Empfängers) nach ihrem Symbol. Sie sieht eine Anfrage vom Server, nicht von dir, und weder die Adresse noch die Mail. Der Server erfährt die Domains der angezeigten Mails.",
              "For this, your Flowplan server asks the sender's website (in “Sent”: the recipient's) for its icon. The website sees a request from the server, not from you, and neither the address nor the mail. The server learns the domains of the messages shown.",
            )
          : t("Nicht verfügbar: Die Administration hat Website-Symbole für alle auf dieser Instanz ausgeschaltet.", "Not available: the administrators have switched website icons off for everyone on this instance.")}
      </p>
    </div>
  );
}

function DesktopWatchSection({ runtime, accounts }: { runtime: MailRuntime; accounts: MailAccount[] }) {
  const t = useT();
  const status = useDesktopWatch(runtime);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const mac = desktopKind() === "mac";
  const label = mac
    ? t("Neue Mails auch melden, wenn Flowplan geschlossen ist (nur auf diesem Mac)", "Announce new mail also when Flowplan is closed (only on this Mac)")
    : t("Neue Mails auch melden, wenn Flowplan geschlossen ist (nur auf diesem PC)", "Announce new mail also when Flowplan is closed (only on this PC)");
  if (!accounts.length) return null;
  const watched = new Map((status?.accounts ?? []).map((a) => [a.accountId, a]));
  const toggle = async (account: MailAccount, on: boolean) => {
    setBusy(account.id);
    setError("");
    try {
      const result = await setAccountWatch(runtime, account, on);
      if (!result.ok) setError(watchErrorText(result.error, t));
    } catch {
      setError(watchErrorText(undefined, t));
    } finally {
      setBusy("");
    }
  };
  const row = (account: MailAccount, text: string) => {
    const entry = watched.get(account.id);
    return (
      <label key={account.id} className="checkbox-label mail-check">
        <input type="checkbox" checked={!!entry} disabled={busy === account.id || status?.available === false} onChange={(e) => void toggle(account, e.target.checked)} />
        <span>
          {text}
          {entry && <span className="muted"> · {watchStateText(entry.state, t)}</span>}
        </span>
      </label>
    );
  };
  return (
    <div className="mail-switch-group" data-testid="mail-desktop-watch">
      {accounts.length === 1 ? row(accounts[0], label) : (
        <>
          <p>{label}</p>
          {accounts.map((account) => row(account, accountLabel(account)))}
        </>
      )}
      <p className="muted">
        {status?.available === false
          ? watchErrorText("no-keystore", t)
          : mac
            ? t(
                "Die Desktop-App bekommt dafür die Anmeldung des Kontos und bewahrt sie verschlüsselt im Schlüsselbund dieses Macs auf – nicht auf dem Server. Sie zeigt Absender und Betreff, solange sie läuft, auch in der Menüleiste.",
                "The desktop app gets the account's sign-in for it and keeps it encrypted in this Mac's keychain – not on the server. It shows sender and subject while it runs, also from the menu bar.",
              )
            : t(
                "Die Desktop-App bekommt dafür die Anmeldung des Kontos und bewahrt sie verschlüsselt im Schlüsselspeicher dieses Computers auf – nicht auf dem Server. Sie zeigt Absender und Betreff, solange sie läuft, auch im Infobereich.",
                "The desktop app gets the account's sign-in for it and keeps it encrypted in this computer's key store – not on the server. It shows sender and subject while it runs, also from the notification area.",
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
