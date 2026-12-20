"use client";
import { AuthNotice, authMessage, authRefusal } from "./auth-action";
import { serverMessage } from "@/modules/i18n/server-message";
// Two-factor sign-in with an authenticator app (modules/auth/two-factor.ts):
// Settings → Konto & Sicherheit (as a setting row), and the screen an instance shows when
// it requires a second factor that the account does not have yet.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useHydrated } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import {
  Copy,
  DownloadSimple,
  Fingerprint,
  ShieldCheck,
  SignOut,
  SpinnerGap,
} from "@phosphor-icons/react";
import {
  browserSupportsWebAuthn,
  startRegistration,
  type RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import { AuthScreen, type AuthFrame } from "./auth-screen";
import { AppProfilesLink } from "./app-profiles-link";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import type { TwoFactorStatus } from "@/modules/auth/two-factor";
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import type { StepUpMethods } from "@/modules/auth/step-up";
import { PasswordInput } from "@/modules/ui/ui/password-input";
import { StepUpDialog, type Confirm } from "./sign-in-methods";

type Setup = {
  secret: string;
  uri: string;
  qr: { size: number; path: string } | null;
};
type TwoFactorFields =
  | { code: string }
  | { password: string }
  | { enabled: boolean; code?: string; password?: string }
  | { response: RegistrationResponseJSON; name: string }
  | { confirm: Confirm };
async function post<T>(path: string, body?: TwoFactorFields, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/auth/${path}`, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new AuthNotice(authRefusal(response.status, serverMessage(data?.error), body));
  return data;
}
// The confirmation field takes the password, a six-digit code from the app
// or a recovery code (passwords have at least ten characters).
const confirmation = (value: string) => {
  const compact = value.replace(/\s/g, "");
  return /^\d{6}$/.test(compact) || /^[a-z0-9]{5}-?[a-z0-9]{5}$/.test(compact)
    ? { code: value }
    : { password: value };
};

const loadStatus = (signal: AbortSignal) => post<{ status: TwoFactorStatus; confirm?: StepUpMethods }>("two-factor", undefined, signal);
const loadPasskeyMethods = (signal: AbortSignal) => post<{ confirm?: StepUpMethods }>("passkeys", undefined, signal);

export function TwoFactorSettings({
  enforced = false,
  onDone,
  row = false,
}: {
  enforced?: boolean;
  onDone?: () => void;
  // In the settings: a setting row with the state; details open under it.
  row?: boolean;
}) {
  const t = useT();
  const [status, setStatus] = useState<TwoFactorStatus | null>(null),
    [setup, setSetup] = useState<Setup | null>(null),
    [codes, setCodes] = useState<string[] | null>(null),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [confirm, setConfirm] = useState(""),
    [open, setOpen] = useState(false),
    // Turning the app on is confirmed like the other sensitive steps
    // (modules/auth/step-up.ts) – right after the sign-in that requires it, that
    // sign-in is enough (recentOk).
    [methods, setMethods] = useState<StepUpMethods | null>(null),
    [confirming, setConfirming] = useState(false);
  useAbortableTask(loadStatus, {
    onSuccess: (result) => {
      setStatus(result.status);
      if (result.confirm) setMethods(result.confirm);
    },
    onError: (cause) => setError(authMessage(cause)),
  });
  const run = async (key: string, action: () => Promise<string | void>) => {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      const message = await action();
      if (message) setNotice(message);
    } catch (e) {
      setError(authMessage(e));
    } finally {
      setBusy("");
    }
  };
  const begin = () => {
    if (methods && !methods.recentOk) {
      setError("");
      setNotice("");
      return setConfirming(true);
    }
    return run("setup", async () => {
      setSetup(await post<Setup>("totp-setup", { confirm: {} }));
    });
  };
  const confirmDialog = confirming && methods && (
    <StepUpDialog
      pending={{
        title: t("Authenticator-App einrichten", "Set up an authenticator app"),
        text: t(
          "Codes aus der App melden dich an und bestätigen Änderungen an deinem Konto. Darum bestätigst du zuerst, dass du es bist.",
          "Codes from the app sign you in and confirm changes to your account. So you first confirm that it is you.",
        ),
        button: t("Weiter", "Continue"),
        run: async (step: Confirm) => {
          setSetup(await post<Setup>("totp-setup", { confirm: step }));
          return t("Bestätigt", "Confirmed");
        },
      }}
      methods={methods}
      onClose={() => setConfirming(false)}
      onDone={() => setConfirming(false)}
    />
  );
  const finishSetup = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code") || "");
    return run("confirm", async () => {
      const result = await post<{
        recoveryCodes: string[];
        status: TwoFactorStatus;
      }>("totp-confirm", { code });
      setSetup(null);
      setCodes(result.recoveryCodes);
      setStatus(result.status);
      return t(
        "Zwei-Faktor-Anmeldung ist eingeschaltet.",
        "Two-factor sign-in is on.",
      );
    });
  };
  const regenerate = () =>
    run("recovery", async () => {
      const result = await post<{
        recoveryCodes: string[];
        status: TwoFactorStatus;
      }>("totp-recovery", confirmation(confirm));
      setConfirm("");
      setCodes(result.recoveryCodes);
      setStatus(result.status);
      return t(
        "Neue Wiederherstellungscodes erstellt – die alten gelten nicht mehr.",
        "New recovery codes created – the old ones no longer work.",
      );
    });
  const disable = () =>
    run("disable", async () => {
      const result = await post<{ status: TwoFactorStatus }>(
        "totp-disable",
        confirmation(confirm),
      );
      setConfirm("");
      setStatus(result.status);
      return t(
        "Zwei-Faktor-Anmeldung ist ausgeschaltet.",
        "Two-factor sign-in is off.",
      );
    });
  // Turning it on needs nothing; turning it off is confirmed like the rest.
  const toggleAfterPasskey = (enabled: boolean) =>
    run("after-passkey", async () => {
      const result = await post<{ status: TwoFactorStatus }>(
        "totp-after-passkey",
        enabled ? { enabled } : { enabled, ...confirmation(confirm) },
      );
      setConfirm("");
      setStatus(result.status);
      return enabled
        ? t(
            "Nach dem Passkey wird jetzt auch ein Code aus der App verlangt.",
            "A code from the app is now also asked for after the passkey.",
          )
        : t(
            "Mit dem Passkey meldest du dich jetzt ohne Code an.",
            "With the passkey you now sign in without a code.",
          );
    });
  const codesText = (codes || []).join("\n");
  const messages = (
    <>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="account-status">
          {notice}
        </p>
      )}
    </>
  );
  const body = codes ? (
        <div className="recovery-codes">
          <p>
            <strong>
              {t("Deine Wiederherstellungscodes", "Your recovery codes")}
            </strong>
            <br />
            {t(
              "Bewahre sie sicher auf, z. B. im Passwortmanager. Jeder Code funktioniert einmal, wenn du keinen Zugriff auf die App hast. Sie werden nur jetzt angezeigt.",
              "Keep them safe, e.g. in your password manager. Each code works once when you cannot reach the app. They are shown only now.",
            )}
          </p>
          <ol className="recovery-code-list display-grid grid-cols-2 gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-18)] m-[0] p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-12)_theme(--spacing-fixed-12)_theme(--spacing-fixed-34)] [background:var(--surface)]">
            {codes.map((c) => (
              <li key={c}>
                <code>{c}</code>
              </li>
            ))}
          </ol>
          <div className="two-factor-actions flex flex-wrap gap-fixed-8">
            <button
              type="button"
              className="button compact"
              onClick={async () => {
                const copied = await copyToClipboard(codesText);
                setNotice(copied ? t("Codes kopiert", "Codes copied") : t("Bitte die Codes von Hand kopieren.", "Please copy the codes by hand."));
              }}
            >
              <Copy size={15} /> {t("Kopieren", "Copy")}
            </button>
            <a
              className="button compact"
              download="flowplan-recovery-codes.txt"
              href={`data:text/plain;charset=utf-8,${encodeURIComponent(codesText + "\n")}`}
            >
              <DownloadSimple size={15} /> {t("Herunterladen", "Download")}
            </a>
            <button
              type="button"
              className="button primary compact"
              onClick={() => {
                setCodes(null);
                onDone?.();
              }}
            >
              {enforced
                ? t("Weiter zu K-Note", "Continue to K-Note")
                : t("Gespeichert", "Saved")}
            </button>
          </div>
        </div>
      ) : setup ? (
        <form method="post" action="/api/auth/no-script" className="totp-setup" onSubmit={finishSetup}>
          <p>
            {t(
              "1. Scanne den QR-Code mit einer Authenticator-App (z. B. Aegis, 2FAS, Google Authenticator, 1Password).",
              "1. Scan the QR code with an authenticator app (e.g. Aegis, 2FAS, Google Authenticator, 1Password).",
            )}
          </p>
          {setup.qr && (
            <svg
              className="totp-qr w-fixed-200 h-fixed-200 max-w-full"
              role="img"
              aria-label={t(
                "QR-Code für die Authenticator-App",
                "QR code for the authenticator app",
              )}
              viewBox={`-4 -4 ${setup.qr.size + 8} ${setup.qr.size + 8}`}
              shapeRendering="crispEdges"
            >
              <rect
                x={-4}
                y={-4}
                width={setup.qr.size + 8}
                height={setup.qr.size + 8}
                fill="#fff"
              />
              <path d={setup.qr.path} fill="#000" />
            </svg>
          )}
          <p className="muted small">
            {t(
              "Kein Scan möglich? Gib diesen Schlüssel in der App ein:",
              "Cannot scan? Enter this key in the app:",
            )}
            <br />
            <code className="totp-secret">
              {setup.secret.match(/.{1,4}/g)?.join(" ")}
            </code>
          </p>
          <label>
            {t(
              "2. Code aus der App eingeben",
              "2. Enter the code from the app",
            )}
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]{6,7}"
              maxLength={7}
              required
              autoFocus
            />
          </label>
          <div className="two-factor-actions flex flex-wrap gap-fixed-8">
            <button className="button primary compact" disabled={!!busy}>
              {busy === "confirm" && <SpinnerGap className="spin" />}
              {t("Bestätigen", "Confirm")}
            </button>
            <button
              type="button"
              className="button compact"
              disabled={!!busy}
              onClick={() => setSetup(null)}
            >
              {t("Abbrechen", "Cancel")}
            </button>
          </div>
        </form>
      ) : !status ? (
        <p className="settings-loading" role="status">{t("Wird geladen …", "Loading …")}</p>
      ) : status.enabled ? (
        <div className="totp-enabled">
          <p>
            <ShieldCheck size={17} /> {t("Eingeschaltet", "On")} ·{" "}
            {t(
              `${status.recoveryLeft} Wiederherstellungscodes übrig`,
              `${status.recoveryLeft} recovery codes left`,
            )}
          </p>
          <label>
            {t(
              "Zum Ändern: Passwort oder aktueller Code aus der App",
              "To change it: password or current code from the app",
            )}
            <PasswordInput
              autoComplete="current-password"
              maxLength={200}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </label>
          <div className="two-factor-actions flex flex-wrap gap-fixed-8">
            <button
              type="button"
              className="button compact"
              disabled={!!busy || !confirm}
              onClick={regenerate}
            >
              {t("Neue Wiederherstellungscodes", "New recovery codes")}
            </button>
            <button
              type="button"
              className="button compact danger"
              disabled={
                !!busy || !confirm || (status.required && !status.passkey)
              }
              onClick={disable}
            >
              {t("Ausschalten", "Turn off")}
            </button>
          </div>
          {status.passkey && (
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={status.afterPasskey}
                disabled={!!busy || (status.afterPasskey && !confirm)}
                onChange={(e) => toggleAfterPasskey(e.target.checked)}
              />
              <span>
                {t(
                  "Auch nach dem Passkey einen Code verlangen",
                  "Also ask for a code after the passkey",
                )}
                <small className="muted">
                  {t(
                    "Ein Passkey reicht sonst allein. Zum Ausschalten oben Passwort oder Code eingeben.",
                    "Otherwise a passkey is enough on its own. To turn this off, enter your password or a code above.",
                  )}
                </small>
              </span>
            </label>
          )}
          {status.required && !status.passkey && (
            <small className="muted">
              {t(
                "Auf dieser Instanz vorgeschrieben – ausschalten geht erst mit einem Passkey.",
                "Required on this instance – turning it off needs a passkey first.",
              )}
            </small>
          )}
        </div>
      ) : (
        <div>
          <p className="muted">
            {status.required
              ? t(
                  "Auf dieser Instanz ist eine Zwei-Faktor-Anmeldung vorgeschrieben.",
                  "Two-factor sign-in is required on this instance.",
                )
              : t(
                  "Nach dem Passwort fragt K-Note nach einem Code aus einer Authenticator-App. Wer sich mit einem Passkey anmeldet, braucht keinen Code.",
                  "After the password, K-Note asks for a code from an authenticator app. Signing in with a passkey needs no code.",
                )}
          </p>
          <button
            type="button"
            className="button"
            disabled={!!busy}
            onClick={begin}
          >
            {busy === "setup" ? (
              <SpinnerGap className="spin" />
            ) : (
              <ShieldCheck size={17} />
            )}
            {t("Authenticator-App einrichten", "Set up an authenticator app")}
          </button>
        </div>
      );
  if (!row)
    return (
      <div className="two-factor">
        {messages}
        {body}
        {confirmDialog}
      </div>
    );
  // In the settings: one row with the state, the details under it.
  const enabled = !!status?.enabled;
  const details = codes || setup || (enabled && open);
  return (
    <>
      <SettingRow
        anchor="two-factor"
        label={t("Zwei-Faktor-Anmeldung", "Two-factor sign-in")}
        description={
          status?.required && !enabled
            ? t("Auf dieser Instanz ist eine Zwei-Faktor-Anmeldung vorgeschrieben.", "Two-factor sign-in is required on this instance.")
            : t("Nach dem Passwort ein Code aus einer Authenticator-App. Mit einem Passkey braucht es keinen Code.", "After the password, a code from an authenticator app. Signing in with a passkey needs no code.")
        }
      >
        {/* "Aus" only where it says something the setup button beside it
            does not: required by the instance, or while setting up (#577). */}
        {status &&
          (enabled ? (
            <StatusBadge tone="ok">{t(`An · ${status.recoveryLeft} Codes übrig`, `On · ${status.recoveryLeft} codes left`)}</StatusBadge>
          ) : status.required || setup || codes ? (
            <StatusBadge tone={status.required ? "warn" : "off"}>{t("Aus", "Off")}</StatusBadge>
          ) : null)}
        {status && !enabled && !setup && !codes && (
          <button type="button" className="button" disabled={!!busy} onClick={begin}>
            {busy === "setup" ? <SpinnerGap className="spin" /> : <ShieldCheck size={17} aria-hidden />}
            {t("Authenticator-App einrichten", "Set up an authenticator app")}
          </button>
        )}
        {enabled && !codes && (
          <button type="button" className="button" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? t("Schließen", "Close") : t("Verwalten", "Manage")}
          </button>
        )}
      </SettingRow>
      {(details || error || notice) && (
        <div className="setting-row wide two-factor" id="two-factor-details">
          {messages}
          {details && body}
        </div>
      )}
      {confirmDialog}
    </>
  );
}

// Signed in, but the instance requires a second factor first.
export function TwoFactorRequired({ name, ...frame }: AuthFrame & { name: string }) {
  const t = useT();
  const passkeys = useHydrated() && browserSupportsWebAuthn();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    // Right after the sign-in, that sign-in confirms the passkey; later
    // the password does (modules/auth/step-up.ts confirmEnrollment).
    [methods, setMethods] = useState<StepUpMethods | null>(null),
    [confirming, setConfirming] = useState(false);
  useAbortableTask(loadPasskeyMethods, {
    onSuccess: (result) => setMethods(result.confirm ?? null),
    onError: () => setMethods(null),
  });
  const register = async (step: Confirm) => {
    const options = await post<
      Parameters<typeof startRegistration>[0]["optionsJSON"]
    >("passkey-register-options", { confirm: step });
    let response;
    try {
      response = await startRegistration({ optionsJSON: options });
    } catch {
      throw new AuthNotice(
        t("Passkey wurde nicht erstellt.", "The passkey was not created."),
      );
    }
    const device =
      navigator.userAgent.match(
        /iPhone|iPad|Mac|Android|Windows|Linux/,
      )?.[0] || "";
    await post("passkey-register", {
      response,
      name: device ? `Passkey · ${device}` : "Passkey",
    });
    location.reload();
    return t("Passkey erstellt", "Passkey added");
  };
  const addPasskey = async () => {
    if (methods && !methods.recentOk) return setConfirming(true);
    setBusy(true);
    setError("");
    try {
      await register({});
    } catch (e) {
      setError(authMessage(e));
      setBusy(false);
    }
  };
  return (
    <AuthScreen
      {...frame}
      screen="two-factor"
      title={t("Zweiten Faktor einrichten", "Set up a second factor")}
      intro={
        <p>
          {t(
            `Hallo ${name}, auf dieser Instanz meldest du dich mit zwei Faktoren an. Richte eine Authenticator-App ein – oder erstelle einen Passkey.`,
            `Hello ${name}, this instance requires two-factor sign-in. Set up an authenticator app – or add a passkey.`,
          )}
        </p>
      }
      after={<AppProfilesLink />}
    >
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <TwoFactorSettings enforced onDone={() => location.reload()} />
      {passkeys && (
        <button
          type="button"
          className="button wide"
          disabled={busy}
          onClick={addPasskey}
        >
          {busy ? <SpinnerGap className="spin" /> : <Fingerprint size={19} />}
          {t("Stattdessen Passkey erstellen", "Add a passkey instead")}
        </button>
      )}
      {confirming && methods && (
        <StepUpDialog
          pending={{
            title: t("Passkey erstellen", "Add a passkey"),
            text: t(
              "Ein Passkey meldet dich an und bestätigt Änderungen an deinem Konto. Darum bestätigst du zuerst, dass du es bist.",
              "A passkey signs you in and confirms changes to your account. So you first confirm that it is you.",
            ),
            button: t("Weiter", "Continue"),
            run: register,
          }}
          methods={methods}
          onClose={() => setConfirming(false)}
          onDone={() => setConfirming(false)}
        />
      )}
      <button
        type="button"
        className="text-button"
        onClick={async () => {
          // As every sign-out on this device (#501, modules/auth/ui/sign-out.ts).
          await import("./sign-out").then((m) => m.clearAccountData()).catch((cause) => setError(authMessage(cause)));
          const done = await fetch("/api/auth/logout", { method: "POST" })
            .then((r): Promise<{ redirect?: string }> => r.json())
            .catch(() => ({ redirect: "/" }));
          // Signed in through a reverse proxy: its portal signs out as well.
          location.assign(done?.redirect || "/");
        }}
      >
        <SignOut size={15} /> {t("Abmelden", "Sign out")}
      </button>
    </AuthScreen>
  );
}
