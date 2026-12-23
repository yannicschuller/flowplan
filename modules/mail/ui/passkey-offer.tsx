"use client";
// Passkeys that unlock the mail vault, made easy to find (docs/specs/mail.md,
// part 3; modules/mail/mail-app/passkey-offer.ts): after unlocking with the
// passphrase or the recovery key one quiet offer above the mail ("Nächstes
// Mal mit Touch ID entsperren?"), and on the lock screen one line pointing
// to the mail settings – both only while no passkey unlocks the vault and
// this device has a built-in authenticator.
import { useState, useSyncExternalStore } from "react";
import { Fingerprint, X } from "@phosphor-icons/react";
import { declinePasskeyOffer, passkeyHintWanted, passkeyOfferDeclined, passkeyOfferWanted, platformKind, platformPasskeyPossible } from "@/modules/mail/mail-app/passkey-offer";
import { desktopOnMac, nativeApp } from "@/modules/ui/native-app";
import { useT } from "@/modules/i18n/ui/i18n";
import { showToast } from "@/modules/ui/ui/toast";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { mailErrorText, useMail, useMailContext } from "./use-mail";

type T = (de: string, en: string) => string;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// Whether this device can unlock with its built-in authenticator (answered
// once per page: it does not change while the page is open). Not in the
// iPhone/Android app: its web view has no WebAuthn of its own (the app
// hands passkey sign-ins to the system's sheet, which gives the page no PRF
// output). The desktop app on Windows answers through Electron (Windows
// Hello); on a Mac its passkeys give no PRF output either, and the app has
// Touch ID of its own (modules/ui/app-biometric.ts).
let possible: Promise<boolean> | null = null;
let possibleAnswer = false;
function subscribePlatformPasskey(changed: () => void) {
  let live = true;
  possible ??=
    typeof window === "undefined" || nativeApp() || desktopOnMac() || /\bFlowplanMobile\//.test(navigator.userAgent)
      ? Promise.resolve(false)
      : platformPasskeyPossible(window.PublicKeyCredential);
  possible
    .then((answer) => {
      possibleAnswer = answer;
      if (live) changed();
    })
    .catch((cause) => {
      console.warn("Mail: platform passkey check failed", cause);
    });
  return () => {
    live = false;
  };
}
export function usePlatformPasskey(): boolean {
  return useSyncExternalStore(subscribePlatformPasskey, () => possibleAnswer, () => false);
}

// "Touch ID", "Windows Hello" or "Passkey", as this device calls it.
export function platformName(t: T) {
  const kind = typeof navigator === "undefined" ? "other" : platformKind(navigator.userAgent);
  return kind === "apple" ? t("Touch ID oder Face ID", "Touch ID or Face ID") : kind === "windows" ? t("Windows Hello", "Windows Hello") : t("Fingerabdruck oder Passkey", "fingerprint or passkey");
}

// Above the mail, after unlocking with the passphrase or the recovery key.
export function PasskeyOffer() {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const can = usePlatformPasskey();
  const [declined, setDeclined] = useState(() => passkeyOfferDeclined(storage(), ctx.userId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!passkeyOfferWanted({ offered: snapshot.passkeyOffer, passkeys: snapshot.passkeys.length, declined, possible: can })) return null;
  const name = platformName(t);
  return (
    <aside className="mail-passkey-offer" aria-label={t("Schneller entsperren", "Unlock faster")} data-testid="mail-passkey-offer">
      <Fingerprint size={20} aria-hidden="true" className="mail-passkey-offer-icon" />
      <div className="mail-passkey-offer-body">
        <p className="mail-passkey-offer-title">{t(`Nächstes Mal mit ${name} entsperren?`, `Unlock with ${name} next time?`)}</p>
        <p className="muted">
          {t(
            "Ein Passkey auf diesem Gerät öffnet den Mail-Tresor ohne Passphrase. Die Passphrase bleibt gültig.",
            "A passkey on this device opens the mail vault without the passphrase. The passphrase keeps working.",
          )}
        </p>
        {error && (
          <p className="form-error text-danger text-md wrap-anywhere" role="alert">
            {error}
          </p>
        )}
        <div className="mail-actions-row">
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await runtime.addPasskey(`${ctx.userName} · Flowplan Mail`);
                runtime.dismissPasskeyOffer();
                showToast({ text: t(`Fertig: Mail entsperrst du jetzt auch mit ${name}.`, `Done: you can now unlock mail with ${name} too.`) });
              } catch (err) {
                setError(mailErrorText(err, t));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("Einrichten", "Set up||action")}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => runtime.dismissPasskeyOffer()}>
            {t("Später", "Later")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              declinePasskeyOffer(storage(), ctx.userId);
              setDeclined(true);
              runtime.dismissPasskeyOffer();
            }}
          >
            {t("Nicht mehr fragen", "Don't ask again")}
          </Button>
        </div>
      </div>
      <IconButton size="sm" label={t("Schließen", "Close")} icon={<X size={14} />} disabled={busy} onClick={() => runtime.dismissPasskeyOffer()} />
    </aside>
  );
}

// On the lock screen, below the unlock button.
export function PasskeyHint() {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const can = usePlatformPasskey();
  const [declined] = useState(() => passkeyOfferDeclined(storage(), ctx.userId));
  const [asked, setAsked] = useState(false);
  if (!passkeyHintWanted({ passkeys: snapshot.passkeys.length, declined, possible: can })) return null;
  return (
    <p className="mail-passkey-hint muted" data-testid="mail-passkey-hint">
      <Fingerprint size={16} aria-hidden="true" />
      <span>
        {asked ? (
          t("Die Mail-Einstellungen öffnen sich nach dem Entsperren.", "The mail settings open once mail is unlocked.")
        ) : (
          <>
            {t(`Schneller entsperren mit ${platformName(t)}: `, `Unlock faster with ${platformName(t)}: `)}
            <button
              type="button"
              className="text-button"
              onClick={() => {
                runtime.request("passkey");
                setAsked(true);
              }}
            >
              {t("in den Mail-Einstellungen einrichten", "set it up in the mail settings")}
            </button>
          </>
        )}
      </span>
    </p>
  );
}
