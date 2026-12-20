"use client";
// The page after a first SSO sign-in whose verified address belongs to an
// existing account (#101): "An account with this e-mail already exists –
// connect it?". The person proves that account – its password (and a code
// if the authenticator app is on) or its passkey – and is then signed in
// with both connected. "Create a separate account instead" only where the
// instance allows new SSO accounts.
import { AuthNotice, authMessage } from "./auth-action";
import { useHydrated } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Fingerprint, SpinnerGap } from "@phosphor-icons/react";
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
import type { PendingLinkInfo } from "@/modules/auth/oidc-link";
import { AuthScreen, authRequest, type AuthFrame } from "./auth-screen";
import { useT } from "@/modules/i18n/ui/i18n";
import { PasswordInput } from "@/modules/ui/ui/password-input";

type Result = { twoFactor?: boolean; returnTo?: string };

export default function LinkAccount({ info, ...frame }: AuthFrame & { info: PendingLinkInfo | null }) {
  const t = useT();
  const post = (path: string, body?: Parameters<typeof authRequest>[2]) => authRequest<Result>(t, path, body);
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [code, setCode] = useState(!!info?.secondFactor);
  const passkeys = useHydrated() && !!info?.passkey && browserSupportsWebAuthn();
  const run = async (key: string, action: () => Promise<Result>) => {
    setBusy(key);
    setError("");
    try {
      const result = await action();
      if (result.twoFactor) {
        setCode(true);
        setBusy("");
        return;
      }
      window.location.assign(result.returnTo || "/");
    } catch (e) {
      setError(authMessage(e));
      setBusy("");
    }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    return run("form", () => (code ? post("link-code", { code: data.get("code") }) : post("link-password", { password: data.get("password") })));
  };
  const passkey = () =>
    run("passkey", async () => {
      const options = await authRequest<Parameters<typeof startAuthentication>[0]["optionsJSON"]>(t, "passkey-options");
      let response;
      try {
        response = await startAuthentication({ optionsJSON: options });
      } catch {
        throw new AuthNotice(t("Der Passkey wurde nicht bestätigt.", "The passkey was not confirmed."));
      }
      return post("link-passkey", response);
    });
  if (!info)
    return (
      <AuthScreen {...frame} screen="link-account" title={t("Anmeldung abgelaufen", "Sign-in expired")} intro={<p>{t("Bitte melde dich noch einmal mit SSO an.", "Please sign in with SSO again.")}</p>}>
        <a className="button primary wide" href="/login">
          {t("Zur Anmeldung", "Go to sign-in")}
        </a>
      </AuthScreen>
    );
  return (
    <AuthScreen
      {...frame}
      screen="link-account"
      title={t("Es gibt schon ein Konto mit dieser E-Mail-Adresse – verbinden?", "An account with this e-mail already exists – connect it?")}
      intro={
        <p>
          {t(
            `Dein SSO-Anbieter hat ${info.email} bestätigt. Bestätige, dass das bestehende K-Note-Konto dir gehört – danach meldest du dich mit SSO und wie bisher an, mit allen deinen Inhalten.`,
            `Your SSO provider confirmed ${info.email}. Confirm that the existing K-Note account is yours – afterwards you sign in with SSO and as before, with all your content.`,
          )}
        </p>
      }
    >
      <form method="post" action="/api/auth/no-script" className="login-form" onSubmit={submit}>
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
        {code ? (
          <label>
            {t("Code aus der Authenticator-App", "Code from the authenticator app")}
            <input name="code" autoComplete="one-time-code" inputMode="text" required maxLength={40} autoFocus />
            <small>{t("Oder einen deiner Wiederherstellungscodes.", "Or one of your recovery codes.")}</small>
          </label>
        ) : (
          info.password && (
            <label>
              {info.ldap ? t("Passwort deines Verzeichniskontos", "Password of your directory account") : t("Passwort des bestehenden Kontos", "Password of the existing account")}
              <PasswordInput name="password" autoComplete="current-password" required maxLength={200} autoFocus />
            </label>
          )
        )}
        {(code || info.password) && (
          <button className="button primary wide" disabled={!!busy}>
            {busy === "form" && <SpinnerGap className="spin" aria-hidden />} {code ? t("Bestätigen und verbinden", "Confirm and connect") : t("Konto verbinden", "Connect account")}
          </button>
        )}
      </form>
      {!code && passkeys && (
        <button type="button" className="button wide" disabled={!!busy} onClick={passkey}>
          {busy === "passkey" ? <SpinnerGap className="spin" aria-hidden /> : <Fingerprint size={19} aria-hidden />} {t("Mit Passkey bestätigen", "Confirm with passkey")}
        </button>
      )}
      <div className="link-account-other flex flex-wrap justify-between gap-fixed-8">
        {info.separate && (
          <button type="button" className="text-button" disabled={!!busy} onClick={() => run("separate", () => post("link-separate"))}>
            {t("Stattdessen ein eigenes Konto erstellen", "Create a separate account instead")}
          </button>
        )}
        <button
          type="button"
          className="text-button"
          disabled={!!busy}
          onClick={() => {
            const leave = () => window.location.assign("/login");
            post("link-cancel").then(leave, leave).catch((cause) => setError(authMessage(cause)));
          }}
        >
          {t("Abbrechen", "Cancel")}
        </button>
      </div>
    </AuthScreen>
  );
}
