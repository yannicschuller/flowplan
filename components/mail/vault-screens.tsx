"use client";
// "Mail einrichten" and "Mail entsperren" (docs/specs/mail.md, part 3): the
// mail passphrase (with a strength hint) and the recovery key shown once,
// like encrypted spaces; unlocking with the passphrase, a passkey (WebAuthn
// PRF, with a hint where to set one up, components/mail/passkey-offer.tsx),
// Face ID / Touch ID / the fingerprint in the iPhone, iPad and Android app
// (lib/app-biometric.ts) or the recovery key with a new passphrase; and the
// reset when both are lost. Keys never leave the browser.
import { useRef, useState } from "react";
import { DownloadSimple, Copy, Fingerprint, Key, LockSimple, ScanSmiley, Warning, EnvelopeSimple } from "@phosphor-icons/react";
import { invalid } from "@/lib/field-error";
import { DecryptError, MAIL_PASSPHRASE_MIN } from "@/lib/mail-vault";
import { passphraseStrength } from "@/lib/mail-app/prefs";
import { CopyButton } from "../confirm-button";
import { useT } from "../i18n";
import { PasswordInput } from "../password-input";
import { download, Modal } from "../ui";
import { confirmDanger } from "../confirm-dialog";
import { Button, EmptyState } from "../ui-kit";
import { mailErrorText, useMail } from "./use-mail";
import { passkeysPossible } from "./runtime";
import { appDeviceLabel, useBiometricDevice } from "../app-unlock";
import { showToast } from "../toast";
import { PasskeyHint } from "./passkey-offer";

type T = (de: string, en: string) => string;

export function recoverySheet(key: string, t: T) {
  return [
    t("Flowplan Mail – Wiederherstellungsschlüssel", "Flowplan Mail – recovery key"),
    "",
    key,
    "",
    t(
      "Mit diesem Schlüssel öffnest du deinen Mail-Tresor (Zugangsdaten deiner Mailkonten), wenn du die Mail-Passphrase vergessen hast. Bewahre ihn offline und sicher auf.",
      "This key opens your mail vault (the sign-in data of your mail accounts) if you forget your mail passphrase. Keep it offline and safe.",
    ),
    t(
      "Ohne Passphrase und ohne diesen Schlüssel musst du deine Konten neu hinzufügen – auch die Administration kann den Tresor nicht öffnen.",
      "Without the passphrase and this key you have to add your accounts again – the administrators can't open the vault either.",
    ),
  ].join("\n");
}

// What is wrong with a new passphrase, and the field it is about (`data-field`).
export function passphraseProblem(passphrase: string, repeat: string, t: T): { field: "passphrase" | "repeat"; text: string } | null {
  if (passphrase.normalize("NFC").length < MAIL_PASSPHRASE_MIN)
    return { field: "passphrase", text: t(`Die Passphrase braucht mindestens ${MAIL_PASSPHRASE_MIN} Zeichen.`, `The passphrase needs at least ${MAIL_PASSPHRASE_MIN} characters.`) };
  if (passphrase !== repeat) return { field: "repeat", text: t("Die Passphrasen stimmen nicht überein.", "The passphrases do not match.") };
  return null;
}

export function StrengthMeter({ passphrase }: { passphrase: string }) {
  const t = useT();
  const level = passphraseStrength(passphrase);
  const words = [
    t(`Zu kurz (mindestens ${MAIL_PASSPHRASE_MIN} Zeichen)`, `Too short (at least ${MAIL_PASSPHRASE_MIN} characters)`),
    t("Schwach", "Weak"),
    t("Geht so", "Fair"),
    t("Gut", "Good"),
    t("Stark", "Strong"),
  ];
  return (
    <div className="mail-strength" data-level={level} aria-live="polite">
      <span className="mail-strength-bar" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} data-on={level >= n ? "" : undefined} />
        ))}
      </span>
      <span className="mail-strength-text">{passphrase ? words[level] : t("Ein langer Satz aus mehreren Wörtern ist gut zu merken und stark.", "A long sentence of several words is easy to remember and strong.")}</span>
    </div>
  );
}

export function RecoveryKeyBox({ recoveryKey }: { recoveryKey: string }) {
  const t = useT();
  return (
    <>
      <code className="mail-recovery" data-testid="mail-recovery-key">
        {recoveryKey}
      </code>
      <div className="mail-actions-row">
        <CopyButton className="ui-button ui-button-secondary ui-size-md" icon={<Copy size={16} />} value={recoveryKey} />
        <Button icon={<DownloadSimple size={16} />} onClick={() => download("flowplan-mail-recovery-key.txt", recoverySheet(recoveryKey, t))}>
          {t("Herunterladen", "Download")}
        </Button>
      </div>
    </>
  );
}

// First use: the passphrase, then the recovery key.
export function MailSetup() {
  const t = useT();
  const { runtime } = useMail();
  const [passphrase, setPassphrase] = useState(""),
    [repeat, setRepeat] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [wrong, setWrong] = useState<"passphrase" | "repeat" | null>(null),
    [prepared, setPrepared] = useState<Awaited<ReturnType<typeof runtime.prepareVault>> | null>(null),
    [kept, setKept] = useState(false);
  return (
    <section className="mail-gate" aria-labelledby="mail-setup-title">
      <div className="mail-gate-card">
        <EnvelopeSimple size={32} aria-hidden="true" className="mail-gate-icon" />
        <h2 id="mail-setup-title">{t("Mail einrichten", "Set up mail")}</h2>
        {!prepared ? (
          <form
            method="post"
            action="/api/auth/no-script"
            className="mail-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const problem = passphraseProblem(passphrase, repeat, t);
              setError(problem?.text ?? "");
              setWrong(problem?.field ?? null);
              if (problem) return e.currentTarget.querySelector<HTMLInputElement>(`[data-field="${problem.field}"]`)?.focus();
              setBusy(true);
              try {
                setPrepared(await runtime.prepareVault(passphrase));
              } catch (err) {
                setError(mailErrorText(err, t));
              } finally {
                setBusy(false);
              }
            }}
          >
            <p>
              {t(
                "Deine Mails laufen direkt zwischen diesem Browser und deinem Mailanbieter, verschlüsselt. Flowplan leitet nur verschlüsselte Daten weiter – die Administration kann weder Mails noch Passwörter lesen.",
                "Your mail travels encrypted between this browser and your mail provider. Flowplan only passes on encrypted data – the administrators can read neither mails nor passwords.",
              )}
            </p>
            <p>
              {t(
                "Zugangsdaten deiner Konten liegen in einem Tresor, den nur deine Mail-Passphrase öffnet. Sie ist nicht dein Anmeldepasswort – wähle eine eigene.",
                "Your accounts' sign-in data is kept in a vault that only your mail passphrase opens. It is not your sign-in password – choose a separate one.",
              )}
            </p>
            <label>
              {t("Mail-Passphrase", "Mail passphrase")}
              <PasswordInput data-field="passphrase" {...invalid("mail-setup-error", wrong === "passphrase")} autoComplete="new-password" autoFocus value={passphrase} onChange={(e) => setPassphrase(e.target.value)} minLength={MAIL_PASSPHRASE_MIN} required />
            </label>
            <StrengthMeter passphrase={passphrase} />
            <label>
              {t("Passphrase wiederholen", "Repeat passphrase")}
              <PasswordInput data-field="repeat" {...invalid("mail-setup-error", wrong === "repeat")} autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
            </label>
            {error && (
              <p id="mail-setup-error" className="form-error" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" variant="primary" loading={busy}>
              {busy ? t("Schlüssel werden erzeugt …", "Generating keys …") : t("Weiter", "Continue")}
            </Button>
          </form>
        ) : (
          <div className="mail-form">
            <p className="mail-warning" role="alert">
              <Warning size={18} weight="fill" aria-hidden="true" />
              {t(
                "Wenn du Passphrase und Wiederherstellungsschlüssel verlierst, kann niemand deinen Mail-Tresor öffnen. Deine Mails bleiben beim Anbieter, aber du musst die Konten neu hinzufügen.",
                "If you lose both the passphrase and the recovery key, nobody can open your mail vault. Your mail stays with your provider, but you have to add the accounts again.",
              )}
            </p>
            <p>{t("Dein Wiederherstellungsschlüssel – er wird nur dieses eine Mal gezeigt:", "Your recovery key – it is shown only this once:")}</p>
            <RecoveryKeyBox recoveryKey={prepared.recoveryKey} />
            <label className="checkbox-label mail-check">
              <input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />
              {t("Ich habe den Wiederherstellungsschlüssel sicher aufbewahrt.", "I have stored the recovery key safely.")}
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <Button
              variant="primary"
              disabled={!kept}
              loading={busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await prepared.commit();
                } catch (err) {
                  setError(mailErrorText(err, t));
                  setBusy(false);
                }
              }}
            >
              {t("Einrichtung abschließen", "Finish setup")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

// After a reload or the auto-lock.
export function MailUnlock() {
  const t = useT();
  const { runtime, snapshot } = useMail();
  const [mode, setMode] = useState<"passphrase" | "recovery">("passphrase"),
    [passphrase, setPassphrase] = useState(""),
    [recovery, setRecovery] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [wrong, setWrong] = useState(false),
    [resetOpen, setResetOpen] = useState(false),
    [offer, setOffer] = useState(false);
  // In the app: Face ID where this app's entry is in the vault, else the
  // offer to set it up with the next passphrase unlock.
  const device = useBiometricDevice("mail", true);
  const appReady = !!device && device.slots.includes("mail") && snapshot.devices.length > 0;
  const unlockWithPassphrase = async () => {
    await runtime.unlock(passphrase);
    if (offer && device && !appReady)
      await runtime
        .addAppDevice(appDeviceLabel())
        .then(() => showToast({ text: t(`${device.name} ist eingerichtet.`, `${device.name} is set up.`) }))
        .catch((err: unknown) => {
          if (!(err instanceof Error && err.message === "cancelled")) showToast({ tone: "error", text: mailErrorText(err, t) });
        });
  };
  // What Mail is opened with: the passphrase, or the recovery key.
  const typed = useRef<HTMLInputElement>(null);
  const run = async (work: () => Promise<void>, byField = false) => {
    setBusy(true);
    setError("");
    setWrong(false);
    try {
      await work();
    } catch (err) {
      setError(mailErrorText(err, t));
      // Only this error is about what was typed: the connection may fail as well.
      if (byField && err instanceof DecryptError) {
        setWrong(true);
        typed.current?.focus();
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mail-gate" aria-labelledby="mail-unlock-title">
      <div className="mail-gate-card">
        <LockSimple size={32} aria-hidden="true" className="mail-gate-icon" />
        <h2 id="mail-unlock-title">{t("Mail entsperren", "Unlock mail")}</h2>
        <form
          method="post"
          action="/api/auth/no-script"
          className="mail-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => (mode === "passphrase" ? unlockWithPassphrase() : runtime.recover(recovery, passphrase)), true);
          }}
        >
          {mode === "recovery" && (
            <label>
              {t("Wiederherstellungsschlüssel", "Recovery key")}
              <input ref={typed} {...invalid("mail-unlock-error", wrong)} autoFocus value={recovery} onChange={(e) => setRecovery(e.target.value)} autoComplete="off" spellCheck={false} required />
            </label>
          )}
          <label>
            {mode === "passphrase" ? t("Mail-Passphrase", "Mail passphrase") : t("Neue Mail-Passphrase", "New mail passphrase")}
            <PasswordInput
              ref={mode === "passphrase" ? typed : undefined}
              {...invalid("mail-unlock-error", wrong && mode === "passphrase")}
              autoFocus={mode === "passphrase"}
              autoComplete={mode === "passphrase" ? "current-password" : "new-password"}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              minLength={mode === "recovery" ? MAIL_PASSPHRASE_MIN : undefined}
              required
            />
          </label>
          {mode === "recovery" && <StrengthMeter passphrase={passphrase} />}
          {mode === "passphrase" && device && !appReady && (
            <label className="checkbox-label mail-check">
              <input type="checkbox" checked={offer} onChange={(e) => setOffer(e.target.checked)} />
              {t(`In dieser App künftig mit ${device.name} entsperren`, `Unlock with ${device.name} in this app from now on`)}
            </label>
          )}
          {error && (
            <p id="mail-unlock-error" className="form-error" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" loading={busy}>
            {t("Entsperren", "Unlock")}
          </Button>
          {mode === "passphrase" && device && appReady && (
            <Button icon={device.face ? <ScanSmiley size={16} /> : <Fingerprint size={16} />} disabled={busy} onClick={() => void run(() => runtime.unlockWithApp())}>
              {t(`Mit ${device.name} entsperren`, `Unlock with ${device.name}`)}
            </Button>
          )}
          {mode === "passphrase" && snapshot.passkeys.length > 0 && passkeysPossible() && (
            <Button icon={<Fingerprint size={16} />} disabled={busy} onClick={() => void run(() => runtime.unlockWithPasskey())}>
              {t("Mit Passkey entsperren", "Unlock with a passkey")}
            </Button>
          )}
          {mode === "passphrase" && <PasskeyHint />}
        </form>
        <div className="mail-gate-links">
          <button type="button" className="text-button" onClick={() => (setMode(mode === "passphrase" ? "recovery" : "passphrase"), setWrong(false))}>
            <Key size={14} aria-hidden="true" />{" "}
            {mode === "passphrase" ? t("Passphrase vergessen? Mit Wiederherstellungsschlüssel öffnen", "Forgot the passphrase? Open with the recovery key") : t("Mit Passphrase entsperren", "Unlock with passphrase")}
          </button>
          <button type="button" className="text-button" onClick={() => setResetOpen(true)}>
            {t("Beides verloren? Neu beginnen", "Lost both? Start over")}
          </button>
        </div>
      </div>
      {resetOpen && <ResetDialog onClose={() => setResetOpen(false)} />}
    </section>
  );
}

function ResetDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { runtime } = useMail();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <Modal
      open
      onClose={onClose}
      title={t("Mail-Tresor löschen", "Delete the mail vault")}
      footer={
        <>
          <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
          <Button
            variant="danger"
            loading={busy}
            onClick={async () => {
              if (!(await confirmDanger(t("Mail-Tresor endgültig löschen?", "Delete the mail vault for good?"), t("Löschen", "Delete")))) return;
              setBusy(true);
              try {
                await runtime.reset();
                onClose();
              } catch (err) {
                setError(mailErrorText(err, t));
                setBusy(false);
              }
            }}
          >
            {t("Tresor löschen", "Delete vault")}
          </Button>
        </>
      }
    >
      <div className="mail-form">
        <p>
          {t(
            "Der Tresor mit den Zugangsdaten deiner Mailkonten wird gelöscht, die zwischengespeicherten Mails auf diesem Gerät auch. Deine Mails beim Anbieter bleiben, wie sie sind. Danach richtest du Mail neu ein und fügst die Konten wieder hinzu.",
            "The vault with your mail accounts' sign-in data is deleted, and so are the mails cached on this device. Your mail at your provider stays as it is. Then you set up mail again and add the accounts once more.",
          )}
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

export function MailLoadFailed() {
  const t = useT();
  const { runtime, snapshot } = useMail();
  return (
    <EmptyState
      role="alert"
      icon={<Warning />}
      title={t("Mail lässt sich gerade nicht laden", "Mail can't be loaded right now")}
      text={mailErrorText(snapshot.loadError, t)}
      action={<Button onClick={() => void runtime.load()}>{t("Erneut versuchen", "Try again")}</Button>}
    />
  );
}
