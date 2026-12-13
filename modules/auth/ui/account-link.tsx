"use client";
// The page behind the links of the e-mails about a dormant account
// (app/reactivate, modules/auth/dormant-accounts.ts): the reactivation link after a
// sign-in, and "Konto behalten" before a deletion. Nothing happens before
// the button.
import { authMessage } from "./auth-action";
import { useState } from "react";
import { SpinnerGap } from "@phosphor-icons/react";
import { AuthScreen, authRequest, type AuthFrame } from "./auth-screen";
import { useT } from "@/modules/i18n/ui/i18n";

export default function AccountLink({ token, keep, ...frame }: AuthFrame & { token: string; keep: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [done, setDone] = useState(false);
  const go = async () => {
    setBusy(true);
    setMessage("");
    try {
      await authRequest(t, "reactivate", { token });
      setDone(true);
    } catch (e) {
      setMessage(authMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const title = done
    ? keep
      ? t("Dein Konto bleibt", "Your account stays")
      : t("Dein Konto ist wieder aktiv", "Your account is active again")
    : keep
      ? t("Konto behalten", "Keep your account")
      : t("Konto reaktivieren", "Reactivate your account");
  const intro = done
    ? t("Melde dich jetzt wie gewohnt an.", "Sign in as usual now.")
    : !token
      ? t("Dieser Link ist unvollständig.", "This link is incomplete.")
      : keep
        ? t(
            "Dein Konto wird dann nicht gelöscht, und alles bleibt, wie es ist. Ruht es, ist es sofort wieder aktiv.",
            "Your account is then not deleted and everything stays as it is. If it is dormant, it is active again right away.",
          )
        : t(
            "Dein Konto ruht, weil du dich länger nicht angemeldet hast. Danach meldest du dich wieder wie gewohnt an.",
            "Your account is dormant because you have not signed in for a while. Afterwards you sign in as usual again.",
          );
  return (
    <AuthScreen {...frame} screen="reactivate" title={title} intro={<p>{intro}</p>}>
      {done ? (
        <a className="button primary wide" href="/">
          {t("Anmelden", "Sign in")}
        </a>
      ) : token ? (
        <>
          {message && (
            <div role="alert" className="error">
              {message}
            </div>
          )}
          <button type="button" className="button primary wide" disabled={busy} onClick={go}>
            {busy ? <SpinnerGap className="spin" aria-hidden /> : null}
            {keep ? t("Konto behalten", "Keep account") : t("Konto reaktivieren", "Reactivate account")}
          </button>
        </>
      ) : null}
    </AuthScreen>
  );
}
