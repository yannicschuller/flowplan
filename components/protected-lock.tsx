"use client";
// The lock screen of a protected page (#950, lib/protected-pages.ts):
// the space's protection password, or a passkey of the person – Face ID,
// Touch ID, Windows Hello or the fingerprint, where the browser offers
// passkeys for this instance. The iPhone, iPad and Android app and the
// desktop app on macOS and Linux have no passkeys in their window
// (lib/native-app.ts): there only the password. Workspace owners remove a
// password nobody knows any more, confirmed once more (lib/step-up.ts).
// Loaded only when a protected page is opened locked.
import { useEffect, useState } from "react";
import { Fingerprint, LockKey } from "@phosphor-icons/react";
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
import { appPasskeysInBrowser, desktopPasskeysInBrowser } from "@/lib/native-app";
import type { StepUpMethods } from "@/lib/step-up";
import { tr } from "@/lib/locale-tag";
import { useT } from "./i18n";
import { api } from "./ui";
import { confirmDanger } from "./confirm-dialog";
import { PasswordInput } from "./password-input";
import { post, StepUpDialog, type Pending } from "./sign-in-methods";

export type ProtectedLockInfo = {
  spaceId: string;
  spaceName: string;
  // The space still has a password (a page marked in a space whose
  // password went stays shut until one is set again).
  password: boolean;
  // The person has a passkey to unlock with.
  passkey: boolean;
  canReset: boolean;
  canManage: boolean;
};
const message = (e: unknown) => (e instanceof Error ? e.message : tr("Das hat nicht geklappt.", "That did not work."));
// Whether a passkey can be used in this window: a browser with WebAuthn,
// not the app's web view or a desktop window without an authenticator.
export function passkeyUsableHere() {
  if (typeof window === "undefined" || !browserSupportsWebAuthn()) return false;
  return !appPasskeysInBrowser() && !desktopPasskeysInBrowser();
}

export default function ProtectedLockScreen({ info, onUnlocked }: { info: ProtectedLockInfo; onUnlocked: () => Promise<unknown> | void }) {
  const t = useT();
  const [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(""),
    [passkeyHere, setPasskeyHere] = useState(false),
    [stepUp, setStepUp] = useState<{ pending: Pending; methods: StepUpMethods } | null>(null);
  useEffect(() => setPasskeyHere(info.passkey && info.password && passkeyUsableHere()), [info.passkey, info.password]);
  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    setError("");
    try {
      await work();
      await onUnlocked();
    } catch (e) {
      setError(message(e));
      setPassword("");
    } finally {
      setBusy("");
    }
  };
  const withPasskey = () =>
    run("passkey", async () => {
      const options = await post<Parameters<typeof startAuthentication>[0]["optionsJSON"]>("protection-passkey-options");
      let passkey: unknown;
      try {
        passkey = await startAuthentication({ optionsJSON: options });
      } catch {
        throw new Error(t("Der Passkey wurde nicht bestätigt.", "The passkey was not confirmed."));
      }
      await post("protection-passkey", { spaceId: info.spaceId, passkey });
    });
  const reset = async () => {
    if (
      !(await confirmDanger(
        t(
          "Schutzpasswort entfernen? Alle geschützten Seiten dieses Bereichs sind dann für alle mit Zugriff wieder offen. Wer das Passwort festgelegt hat, wird benachrichtigt.",
          "Remove the protection password? Every protected page of this space is then open again to everyone with access. Whoever set the password is notified.",
        ),
        t("Entfernen", "Remove"),
      ))
    )
      return;
    setBusy("reset");
    setError("");
    try {
      const { confirm: methods } = await post("sign-in-methods");
      setStepUp({
        methods,
        pending: {
          title: t("Schutzpasswort zurücksetzen", "Reset protection password"),
          text: t("Bestätige zur Sicherheit, dass du das Schutzpasswort dieses Bereichs entfernen möchtest.", "For security, confirm that you want to remove this space's protection password."),
          danger: true,
          button: t("Zurücksetzen", "Reset"),
          run: async (confirm) => {
            await post("protection-reset", { spaceId: info.spaceId, confirm });
            return t("Schutzpasswort entfernt.", "Protection password removed.");
          },
        },
      });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <>
      <form
        method="post"
        action="/api/auth/no-script"
        className="journal-lock protected-lock"
        onSubmit={(e) => {
          e.preventDefault();
          void run("password", async () => await api("/api/command", { action: "protection.unlock", spaceId: info.spaceId, password }));
        }}
      >
        <LockKey size={36} weight="duotone" aria-hidden />
        <h2>{t("Diese Seite ist geschützt", "This page is protected")}</h2>
        {info.password ? (
          <>
            <p>
              {t(
                `Gib das Schutzpasswort des Bereichs „${info.spaceName}“ ein. Danach bleibt er 15 Minuten offen.`,
                `Enter the protection password of the space “${info.spaceName}”. It then stays open for 15 minutes.`,
              )}
            </p>
            <PasswordInput
              name="protection-password"
              autoComplete="off"
              autoFocus
              aria-label={t("Schutzpasswort", "Protection password")}
              maxLength={200}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {error && (
              <p className="journal-lock-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="button primary" disabled={!!busy || !password}>
              {t("Entsperren", "Unlock")}
            </button>
            {passkeyHere && (
              <button type="button" className="button" disabled={!!busy} onClick={() => void withPasskey()}>
                <Fingerprint size={16} aria-hidden /> {t("Mit Passkey entsperren", "Unlock with passkey")}
              </button>
            )}
          </>
        ) : (
          <p>
            {t(
              "Der Bereich hat kein Schutzpasswort mehr. Wer ihn verwaltet, legt in den Einstellungen des Bereichs ein neues fest – dann öffnet es die Seite wieder.",
              "The space has no protection password any more. Whoever manages it sets a new one in the space's settings – it then opens the page again.",
            )}
          </p>
        )}
        {info.canReset && (
          <button type="button" className="button compact" disabled={!!busy} onClick={() => void reset()}>
            {t("Schutzpasswort zurücksetzen", "Reset protection password")}
          </button>
        )}
      </form>
      {stepUp && (
        <StepUpDialog
          pending={stepUp.pending}
          methods={stepUp.methods}
          onClose={() => setStepUp(null)}
          onDone={() => {
            setStepUp(null);
            void onUnlocked();
          }}
        />
      )}
    </>
  );
}
