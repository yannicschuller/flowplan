"use client";
// The page behind the link of an account an administrator created (#433,
// lib/account-create.ts): choose the first password, then straight into
// Flowplan.
import { useState, type FormEvent } from "react";
import { SpinnerGap } from "@phosphor-icons/react";
import { AuthScreen, authRequest, type AuthFrame } from "./auth-screen";
import { useT } from "./i18n";
import { AppProfilesLink } from "./app-profiles-link";
import { PasswordField } from "./password-input";
import { invalid } from "@/lib/field-error";

export default function WelcomePassword({ token, account, ...frame }: AuthFrame & { token: string; account: { name: string; email: string } | null }) {
  const t = useT();
  const [busy, setBusy] = useState(false),
    [differ, setDiffer] = useState(false),
    [message, setMessage] = useState("");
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
    let signedIn = false;
    try {
      const data = await authRequest<{ twoFactor?: boolean }>(t, "welcome", { token, password });
      // Signed in (a second step, should the account have one, on the sign-in page).
      signedIn = true;
      location.assign(data.twoFactor ? "/login" : "/");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      // Signed in: the button stays off until the next page is there.
      if (!signedIn) setBusy(false);
    }
  };
  if (!account || !token)
    return (
      <AuthScreen
        {...frame}
        screen="welcome"
        title={t("Link abgelaufen", "Link expired")}
        intro={
          <p>
            {t(
              "Dieser Link ist abgelaufen, wurde schon benutzt oder ist unvollständig. Bitte die Person, die dein Konto erstellt hat, um einen neuen Link. Hast du dein Passwort schon festgelegt, melde dich einfach an.",
              "This link has expired, was used already or is incomplete. Ask the person who created your account for a new link. If you have set your password already, just sign in.",
            )}
          </p>
        }
        after={<AppProfilesLink />}
      >
        <a className="button primary wide" href="/login">
          {t("Zur Anmeldung", "Go to sign-in")}
        </a>
      </AuthScreen>
    );
  return (
    <AuthScreen
      {...frame}
      screen="welcome"
      title={t("Willkommen – Passwort festlegen", "Welcome – set your password")}
      intro={
        <p>
          {t(
            `Für dich wurde ein Konto erstellt: ${account.name} (${account.email}). Leg jetzt dein Passwort fest – danach bist du direkt angemeldet.`,
            `An account was created for you: ${account.name} (${account.email}). Set your password now – you are signed in right afterwards.`,
          )}
        </p>
      }
      after={<AppProfilesLink />}
    >
      <form method="post" action="/api/auth/no-script" className="login-form" onSubmit={submit}>
        {message && (
          <div id="welcome-error" role="alert" className="error">
            {message}
          </div>
        )}
        {/* For password managers: the account the password belongs to. */}
        <input type="email" name="email" autoComplete="username" value={account.email} readOnly hidden />
        <PasswordField label={t("Passwort", "Password")} hint={t("Mindestens 10 Zeichen.", "At least 10 characters.")} name="password" autoComplete="new-password" required minLength={10} maxLength={200} />
        <PasswordField label={t("Passwort wiederholen", "Repeat password")} name="repeat" {...invalid("welcome-error", differ)} autoComplete="new-password" required minLength={10} maxLength={200} />
        <button className="button primary wide" disabled={busy}>
          {busy ? <SpinnerGap className="spin" aria-hidden /> : null}
          {t("Passwort festlegen und anmelden", "Set password and sign in")}
        </button>
      </form>
    </AuthScreen>
  );
}
