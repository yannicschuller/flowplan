"use client";
// The page behind a reset link: set a new password, then sign in.
import { useState, type FormEvent } from "react";
import { SpinnerGap } from "@phosphor-icons/react";
import { AuthScreen, authRequest, type AuthFrame } from "./auth-screen";
import { useT } from "./i18n";
import { AppProfilesLink } from "./app-profiles-link";
import { PasswordField } from "./password-input";
import { invalid } from "@/lib/field-error";

// `confirmed`: the confirmation link of a new account, opened in another
// browser than the one that signed up – its owner chooses the password now.
// That address is confirmed already, so "Vergessen?" sends a new link here
// too. `token`: "" once the link no longer works; `newLink`: this instance
// can send another.
export default function ResetPassword({ token, confirmed = false, newLink = false, ...frame }: AuthFrame & { token: string; confirmed?: boolean; newLink?: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [refused, setRefused] = useState(false),
    [differ, setDiffer] = useState(false),
    [done, setDone] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") || "");
    const differing = password !== String(form.get("repeat") || "");
    setDiffer(differing);
    if (differing) {
      setMessage(t("Die beiden Passwörter sind nicht gleich.", "The two passwords differ."));
      event.currentTarget.querySelector<HTMLInputElement>('[name="repeat"]')?.focus();
      return;
    }
    setBusy(true);
    setMessage("");
    setRefused(false);
    try {
      await authRequest(t, "reset", { token, password });
      setDone(true);
    } catch (e) {
      setMessage((e as Error).message);
      setRefused((e as { status?: number }).status === 400);
    } finally {
      setBusy(false);
    }
  };
  const title = done
    ? confirmed
      ? t("Passwort festgelegt.", "Password set.")
      : t("Passwort geändert.", "Password changed.")
    : !token
      ? t("Link abgelaufen", "Link expired")
      : confirmed
        ? t("Adresse bestätigt – Passwort festlegen", "Address confirmed – set your password")
        : t("Neues Passwort", "New password");
  const waysOn = (
    <>
      {newLink && (
        <a className="button wide" href="/login?forgot=1">
          {t("Neuen Link anfordern", "Request a new link")}
        </a>
      )}
      <a className="button wide" href="/login">
        {t("Zur Anmeldung", "Go to sign-in")}
      </a>
    </>
  );
  return (
    <AuthScreen
      {...frame}
      screen="reset"
      title={title}
      intro={
        done ? (
          <p>{t("Melde dich jetzt mit dem neuen Passwort an.", "Sign in with the new password now.")}</p>
        ) : !token ? (
          <p>
            {t("Dieser Link ist abgelaufen, wurde schon benutzt oder ist unvollständig.", "This link has expired, was used already or is incomplete.")}
            {!newLink && ` ${t("Bitte die Administration um einen neuen.", "Ask the administrators for a new one.")}`}
          </p>
        ) : confirmed ? (
          <p>
            {t(
              "Der Link wurde nicht in dem Browser geöffnet, in dem das Konto erstellt wurde. Damit nur du dich anmelden kannst, legst du das Passwort jetzt fest – ein vorher gewähltes gilt nicht mehr. Danach erscheinen auch Arbeitsbereiche, zu denen du eingeladen wurdest.",
              "The link was not opened in the browser where the account was created. So that only you can sign in, set the password now – one chosen before no longer applies. Afterwards, workspaces you were invited to appear as well.",
            )}
          </p>
        ) : null
      }
      after={<AppProfilesLink />}
    >
      {done ? (
        <a className="button primary wide" href="/login">
          {t("Zur Anmeldung", "Go to sign-in")}
        </a>
      ) : !token ? (
        waysOn
      ) : (
        <form method="post" action="/api/auth/no-script" className="login-form" onSubmit={submit}>
          {message && (
            <div id="reset-error" role="alert" className="error">
              {message}
            </div>
          )}
          <PasswordField label={t("Neues Passwort", "New password")} hint={t("Mindestens 10 Zeichen.", "At least 10 characters.")} name="password" autoComplete="new-password" required minLength={10} maxLength={200} />
          <PasswordField label={t("Passwort wiederholen", "Repeat password")} name="repeat" {...invalid("reset-error", differ)} autoComplete="new-password" required minLength={10} maxLength={200} />
          <button className="button primary wide" disabled={busy}>
            {busy ? <SpinnerGap className="spin" aria-hidden /> : null}
            {t("Passwort festlegen", "Set password")}
          </button>
          {refused && waysOn}
        </form>
      )}
    </AuthScreen>
  );
}
