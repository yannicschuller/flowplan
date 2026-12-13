"use client";
// The page behind the links of a change of the e-mail address (#405): the
// one to the new address confirms it, the one to the old address cancels
// the pending change. Nothing happens before the button.
import { authMessage } from "./auth-action";
import { useState } from "react";
import { SpinnerGap } from "@phosphor-icons/react";
import { AuthScreen, authRequest, type AuthFrame } from "./auth-screen";
import { useT } from "@/modules/i18n/ui/i18n";

export default function EmailChangeLink({ token, cancel, ...frame }: AuthFrame & { token: string; cancel: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [done, setDone] = useState<{ email?: string; cancelled?: boolean } | null>(null);
  const go = async () => {
    setBusy(true);
    setMessage("");
    try {
      setDone(await authRequest<{ email?: string; cancelled?: boolean }>(t, cancel ? "email-cancel" : "email-confirm", { token }));
    } catch (e) {
      setMessage(authMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const title = done
    ? cancel
      ? done.cancelled
        ? t("Änderung abgebrochen", "Change cancelled")
        : t("Nichts abzubrechen", "Nothing to cancel")
      : t("Neue Adresse bestätigt", "New address confirmed")
    : cancel
      ? t("Änderung der E-Mail-Adresse abbrechen", "Cancel the e-mail address change")
      : t("Neue E-Mail-Adresse bestätigen", "Confirm your new e-mail address");
  const intro = done
    ? cancel
      ? done.cancelled
        ? t(
            "Die Adresse deines Kontos bleibt, wie sie war. Warst du das nicht, ändere jetzt dein Passwort.",
            "Your account keeps its address. If this wasn't you, change your password now.",
          )
        : t(
            "Es wartet keine Änderung mehr – sie wurde schon bestätigt, abgebrochen oder ist abgelaufen. Wurde deine Adresse ohne dich geändert, wende dich an die Administration.",
            "No change is waiting any more – it was confirmed, cancelled or has expired. If your address was changed without you, contact the administrators.",
          )
      : t(`Du meldest dich ab jetzt mit ${done.email || ""} an.`, `From now on you sign in with ${done.email || ""}.`)
    : !token
      ? t("Dieser Link ist unvollständig.", "This link is incomplete.")
      : cancel
        ? t("Die neue Adresse wird dann nicht übernommen; ihr Bestätigungslink gilt nicht mehr.", "The new address is then not taken over; its confirmation link stops working.")
        : t("Danach meldest du dich mit dieser Adresse an, und E-Mails von K-Note kommen hierher.", "You then sign in with this address, and e-mails from K-Note come here.");
  return (
    <AuthScreen {...frame} screen="email-change" title={title} intro={<p>{intro}</p>}>
      {done ? (
        <a className="button primary wide" href="/">
          {t("Zu K-Note", "Go to K-Note")}
        </a>
      ) : token ? (
        <>
          {message && (
            <div role="alert" className="error">
              {message}
            </div>
          )}
          <button type="button" className={`button wide ${cancel ? "danger-solid" : "primary"}`} disabled={busy} onClick={go}>
            {busy ? <SpinnerGap className="spin" aria-hidden /> : null}
            {cancel ? t("Änderung abbrechen", "Cancel the change") : t("Adresse bestätigen", "Confirm address")}
          </button>
        </>
      ) : null}
    </AuthScreen>
  );
}
