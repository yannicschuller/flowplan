"use client";
// The lock screen of a PIN-protected journal. Cut verbatim out of
// modules/journal/ui/journal-parts.tsx, which re-exports it, so that the
// databases module (a related record that is a locked journal) need not
// import the journal module above it.
import { useHydrated } from "@tanstack/react-router";
import { useState } from "react";
import { Fingerprint, LockKey } from "@phosphor-icons/react";
import { passkeyUsableHere, unlockWithPasskey } from "@/modules/auth/ui/passkey-unlock";
import { AppUnlockButton, AppUnlockCancelled, AppUnlockOffer, acceptAppUnlockOffer, unlockWithApp, useAppUnlock, type AppUnlockInfo } from "@/modules/auth/ui/app-unlock-light";
import { tr } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { post, StepUpDialog, type Pending } from "@/modules/auth/ui/sign-in-methods";
import type { StepUpMethods } from "@/modules/auth/step-up";

const message = (e: Error | undefined) =>
  e instanceof Error ? e.message : tr("Das hat nicht geklappt.", "That did not work.");

export function JournalLockScreen({
  journalId,
  canReset = false,
  passkey = false,
  appUnlock,
  onUnlocked,
}: {
  journalId: string;
  // Owners of the workspace remove a PIN nobody knows any more.
  canReset?: boolean;
  // Whoever set the PIN (and has a passkey) may unlock with it instead,
  // where this window offers passkeys (modules/auth/ui/passkey-unlock.ts).
  passkey?: boolean;
  // Face ID, Touch ID or the fingerprint in the app, for whoever set the
  // PIN (modules/auth/ui/app-unlock.tsx).
  appUnlock?: AppUnlockInfo;
  onUnlocked: () => Promise<void> | void;
}) {
  const t = useT();
  const app = useAppUnlock(appUnlock);
  const [offer, setOffer] = useState(false);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const passkeyHere = useHydrated() && passkey && passkeyUsableHere();
  const withPasskey = async () => {
    setBusy(true);
    setError("");
    try {
      await unlockWithPasskey("journal-passkey", { pageId: journalId });
      await onUnlocked();
    } catch (err) {
      setError(message(err instanceof Error ? err : undefined));
    } finally {
      setBusy(false);
    }
  };
  const withApp = async () => {
    setBusy(true);
    setError("");
    try {
      await unlockWithApp({ kind: "journal", id: journalId });
      await onUnlocked();
    } catch (err) {
      if (!(err instanceof AppUnlockCancelled)) setError(message(err instanceof Error ? err : undefined));
    } finally {
      setBusy(false);
    }
  };
  // The reset is confirmed once more (modules/auth/step-up.ts), in the same dialog as
  // the sign-in methods: password, code from the app, passkey or a fresh
  // sign-in.
  const [stepUp, setStepUp] = useState<{ pending: Pending; methods: StepUpMethods } | null>(null);
  const reset = async () => {
    if (!(await confirmDanger(t("PIN entfernen? Das Journal ist dann für alle mit Zugriff wieder offen. Wer es erstellt hat, wird benachrichtigt.", "Remove the PIN? The journal is then open again to everyone with access. Whoever created it is notified."), t("Entfernen", "Remove"))))
      return;
    setBusy(true);
    setError("");
    try {
      const { confirm: methods } = await post("sign-in-methods");
      setStepUp({
        methods,
        pending: {
          title: t("PIN zurücksetzen", "Reset PIN"),
          text: t("Bestätige zur Sicherheit, dass du die PIN dieses Journals entfernen möchtest.", "For security, confirm that you want to remove this journal's PIN."),
          danger: true,
          button: t("PIN zurücksetzen", "Reset PIN"),
          run: async (confirm) => {
            await post("journal-pin-reset", { pageId: journalId, confirm });
            return t("PIN entfernt.", "PIN removed.");
          },
        },
      });
    } catch (err) {
      setError(message(err instanceof Error ? err : undefined));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
    <form
      method="post"
      action="/api/auth/no-script"
      className="journal-lock display-grid justify-items-center gap-fixed-10 m-[theme(--spacing-fixed-48)_auto] p-fixed-28 text-center [background:var(--surface)]"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await api("/api/command", { action: "journal.unlock", pageId: journalId, pin });
          if (offer && app.canOffer && appUnlock) await acceptAppUnlockOffer({ kind: "journal", id: journalId }, { pin }, appUnlock, app.stored, app.name);
          await onUnlocked();
        } catch (err) {
          setError(message(err instanceof Error ? err : undefined));
          setPin("");
        } finally {
          setBusy(false);
        }
      }}
    >
      <LockKey size={36} weight="duotone" />
      <h2>{t("Dieses Journal ist gesperrt", "This journal is locked")}</h2>
      <p>{t("Gib die PIN ein, um die Einträge zu sehen.", "Enter the PIN to see the entries.")}</p>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        aria-label="PIN"
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
      />
      {error && <p className="journal-lock-error" role="alert">{error}</p>}
      {app.canOffer && <AppUnlockOffer name={app.name} checked={offer} onChange={setOffer} />}
      <button type="submit" className="button primary" disabled={busy || pin.length < 4}>
        {t("Entsperren", "Unlock")}
      </button>
      {app.canUnlock && <AppUnlockButton name={app.name} face={app.face} disabled={busy} onClick={withApp} />}
      {passkeyHere && (
        <button type="button" className="button" disabled={busy} onClick={withPasskey}>
          <Fingerprint size={16} aria-hidden /> {t("Mit Passkey entsperren", "Unlock with passkey")}
        </button>
      )}
      {canReset && (
        <button
          type="button"
          className="button compact"
          disabled={busy}
          onClick={reset}
        >
          {t("PIN zurücksetzen", "Reset PIN")}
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
          Promise.resolve(onUnlocked()).catch((e) => setError(message(e instanceof Error ? e : undefined)));
        }}
      />
    )}
    </>
  );
}
