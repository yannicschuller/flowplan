"use client";
// The notice after signing in to an account marked for deletion because its
// address is unconfirmed (#436, modules/auth/unconfirmed-deletion.ts): the day, and
// "Bestätigungslink erneut senden". Signing in does not keep the account –
// only confirming the address does –, so it stays until then.
import { accountMessage } from "./account-message";
import { displayDate } from "@/modules/shared/display-date";
import { useState, useSyncExternalStore } from "react";
import { Warning } from "@phosphor-icons/react";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { api } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";

// False while the server's HTML shows and React has not taken over yet.
const noSubscription = () => () => {};
const useHydrated = () => useSyncExternalStore(noSubscription, () => true, () => false);

export function UnconfirmedDeletionNotice({ due }: { due: number }) {
  const t = useT();
  // The page arrives rendered on the server, notice included; until the
  // app's scripts have taken over, a click on the button did nothing at all
  // (no request, no message – on a slow device for a second or more). It
  // stays disabled until then.
  const hydrated = useHydrated();
  const [state, setState] = useState<{ busy: boolean; note: string; error: boolean }>({ busy: false, note: "", error: false });
  const date = displayDate(due);
  return (
    <div className="unconfirmed-deletion-banner flex flex-wrap items-center gap-[theme(--spacing-fixed-10)_theme(--spacing-fixed-14)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-18)] [background:color-mix(in_srgb,_var(--signal)_12%,_var(--bg))] [border-bottom:theme(--spacing-fixed-1)_solid_color-mix(in_srgb,_var(--signal)_30%,_var(--border))] [font-size:var(--text-md)]" role="alert">
      <Warning size={18} weight="fill" aria-hidden />
      <span>
        <strong>{t(`Dein Konto wird am ${date} gelöscht – bestätige jetzt deine Adresse.`, `Your account will be deleted on ${date} – confirm your address now.`)}</strong>{" "}
        {t(
          "Öffne den Link aus der E-Mail, am besten in diesem Browser. Anmelden allein verhindert die Löschung nicht.",
          "Open the link from the e-mail, ideally in this browser. Signing in alone does not stop the deletion.",
        )}
        {state.note && (
          <small className={state.error ? "error" : undefined} role="status">
            {state.note}
          </small>
        )}
      </span>
      <ConfirmButton
        className="button primary"
        disabled={!hydrated || state.busy}
        done={t("Unterwegs", "On its way")}
        onClick={async () => {
          setState({ busy: true, note: "", error: false });
          try {
            const result = await api<{ email: string }>("/api/command", { action: "account.keepLink" });
            setState({ busy: false, note: t(`Ein neuer Link ist an ${result.email} unterwegs.`, `A new link is on its way to ${result.email}.`), error: false });
            return true;
          } catch (e) {
            setState({ busy: false, note: accountMessage(e), error: true });
            return false;
          }
        }}
      >
        {t("Bestätigungslink erneut senden", "Resend confirmation link")}
      </ConfirmButton>
    </div>
  );
}
