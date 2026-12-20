"use client";
// Settings → Konto & Sicherheit: the display name, the e-mail address, the
// password and the passkeys of an account with e-mail and password, as rows of the settings
// cards (modules/settings-kit/ui/settings-ui.tsx). The authenticator app is in
// modules/auth/ui/two-factor.tsx; SSO accounts are managed by their provider.
import { reportError } from "@/modules/ui/ui/ui";
import { AuthNotice, authMessage, authRefusal } from "./auth-action";
import { displayDate, displayDateTime } from "@/modules/shared/display-date";
import { serverMessage } from "@/modules/i18n/server-message";
import { appPasskeysInBrowser, desktopApp, desktopPasskeyLink, desktopPasskeysInBrowser, desktopPasskeysInWindow, nativeApp } from "@/modules/ui/native-app";
import { APP_PASSKEY_WAIT_MS, appAddsPasskey, passkeyName, waitForAppPasskey, waitForDesktopPasskey, type DesktopPasskeyPoll } from "@/modules/auth/app-passkey";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useHydrated } from "@tanstack/react-router";
import { useRef, useState, type FormEvent } from "react";
import { Fingerprint, Plus, Trash } from "@phosphor-icons/react";
import { browserSupportsWebAuthn, startRegistration, type RegistrationResponseJSON } from "@simplewebauthn/browser";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { CONTROL, SaveState, StatusBadge, useSaveState } from "@/modules/ui/ui/form-primitives";
import { PasswordInput } from "@/modules/ui/ui/password-input";
import { StepUpDialog, post as postStep, type Confirm } from "./sign-in-methods";
import type { StepUpMethods } from "@/modules/auth/step-up";

type Passkey = { id: string; name: string; created_at: number; last_used_at: number | null };
type AccountFields =
  | { name: string; response?: RegistrationResponseJSON }
  | { current: FormDataEntryValue | null; next: FormDataEntryValue | null }
  | { token: string | null }
  | { id: string }
  | { confirm: Confirm };
async function post<T = { ok: true; passkeys: Passkey[]; confirm?: StepUpMethods }>(path: string, body?: AccountFields, signal?: AbortSignal): Promise<T> {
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

// A short note next to a control: what just happened or what went wrong.
function Note({ text, error }: { text: string; error?: boolean }) {
  if (!text) return null;
  return error ? (
    <span role="alert" className="save-state gap-fixed-6 min-h-fixed-20 error">
      {text}
    </span>
  ) : (
    <span role="status" className="save-state gap-fixed-6 min-h-fixed-20 saved">
      {text}
    </span>
  );
}

// The display name: saved when the field is left or with Enter.
export function ProfileNameRow<Refresh>({ name, onRenamed }: { name: string; onRenamed: () => Refresh }) {
  const t = useT();
  const [value, setValue] = useState(name);
  const [status, run] = useSaveState();
  const [previousName, setPreviousName] = useState(name);
  if (name !== previousName) {
    setPreviousName(name);
    setValue(name);
  }
  const save = () => {
    const next = value.trim();
    if (!next || next === name) return;
    run(async () => {
      try {
        await post("profile", { name: next });
        await onRenamed();
      } catch (cause) {
        throw new AuthNotice(authMessage(cause));
      }
    }).catch((cause) => reportError(authMessage(cause)));
  };
  return (
    <SettingRow label={t("Anzeigename", "Display name")} id="profile-name" description={t("Erscheint bei Kommentaren, Erwähnungen und in der Mitgliederliste.", "Shown with comments, mentions and in the member list.")}>
      <input
        id="profile-name"
        className={CONTROL.lg}
        value={value}
        required
        maxLength={80}
        autoComplete="name"
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          }
        }}
      />
      <SaveState status={status} />
    </SettingRow>
  );
}

// The password: a button that opens the form under the row.
export function PasswordRow() {
  const t = useT();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [done, setDone] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError("");
    if (data.get("next") !== data.get("repeat")) return setError(t("Die beiden neuen Passwörter sind nicht gleich.", "The two new passwords differ."));
    setBusy(true);
    try {
      await post("password-change", { current: data.get("current"), next: data.get("next") });
      form.reset();
      setOpen(false);
      setDone(t("Passwort geändert", "Password changed"));
    } catch (e) {
      setError(authMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SettingRow anchor="password" label={t("Passwort", "Password")} description={t("Mindestens 10 Zeichen. Andere Geräte bleiben angemeldet.", "At least 10 characters. Other devices stay signed in.")}>
        <Note text={done} />
        {!open && (
          <button
            type="button"
            className="button"
            aria-expanded={false}
            aria-controls="password-form"
            onClick={() => {
              setDone("");
              setError("");
              setOpen(true);
            }}
          >
            {t("Passwort ändern …", "Change password …")}
          </button>
        )}
      </SettingRow>
      {open && (
        <form method="post" action="/api/auth/no-script" id="password-form" className="setting-row wide account-form" onSubmit={submit}>
          <label>
            {t("Bisheriges Passwort", "Current password")}
            <PasswordInput className={CONTROL.lg} name="current" autoComplete="current-password" required maxLength={200} autoFocus />
          </label>
          <label>
            {t("Neues Passwort", "New password")}
            <PasswordInput className={CONTROL.lg} name="next" autoComplete="new-password" required minLength={10} maxLength={200} />
          </label>
          <label>
            {t("Neues Passwort wiederholen", "Repeat new password")}
            <PasswordInput className={CONTROL.lg} name="repeat" autoComplete="new-password" required minLength={10} maxLength={200} />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="account-form-actions flex flex-wrap gap-fixed-8">
            <button className="button primary" disabled={busy}>
              {t("Passwort ändern", "Change password")}
            </button>
            <button type="button" className="button" disabled={busy} onClick={() => setOpen(false)}>
              {t("Abbrechen", "Cancel")}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

// Passkeys: how many, "add", and the list under the row.
const loadPasskeys = (signal: AbortSignal) => post("passkeys", undefined, signal);
export function PasskeysRow() {
  const t = useT();
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const hydrated = useHydrated();
  const supported = !hydrated || browserSupportsWebAuthn();
  // The desktop app on macOS and Linux: its window has no authenticator, so
  // "add" would wait forever – passkeys are added in the browser there.
  const inBrowser = hydrated && desktopPasskeysInBrowser();
  // The iPhone/iPad/Android app: its web view cannot make passkeys either.
  // "sheet": the app makes one in the system's sign-in sheet
  // (modules/auth/app-passkey.ts); older apps through the system browser.
  const inApp = !hydrated ? null : appAddsPasskey(nativeApp()) ? "sheet" : appPasskeysInBrowser();
  // The desktop app that opens the one-time link in the default browser
  // (modules/auth/app-passkey.ts): on a Mac the passkey goes to the iCloud Keychain.
  // With Touch ID in the window as well, "Passkey hinzufügen" offers both.
  const desktopLink = hydrated && desktopPasskeyLink();
  const inWindow = hydrated && desktopPasskeysInWindow();
  const [choosing, setChoosing] = useState(false),
    [waitingBrowser, setWaitingBrowser] = useState(false);
  const stopWaiting = useRef(false);
  const [note, setNote] = useState<{ text: string; error?: boolean }>({ text: "" }),
    [busy, setBusy] = useState("");
  // Adding a passkey is confirmed like the other sensitive steps
  // (modules/auth/step-up.ts): what the account confirms with, and the open dialog.
  const [methods, setMethods] = useState<StepUpMethods | null>(null),
    [confirming, setConfirming] = useState<((confirm: Confirm) => Promise<string>) | null>(null);
  const listed = (r: { passkeys: Passkey[]; confirm?: StepUpMethods }) => {
    setPasskeys(r.passkeys);
    if (r.confirm) setMethods(r.confirm);
  };
  useAbortableTask(loadPasskeys, {
    onSuccess: listed,
    onError: (cause) => setNote({ text: authMessage(cause), error: true }),
  });
  const run = async (key: string, action: () => Promise<string>) => {
    setBusy(key);
    setNote({ text: "" });
    try {
      setNote({ text: await action() });
    } catch (e) {
      setNote({ text: authMessage(e), error: true });
    } finally {
      setBusy("");
    }
  };
  const date = (ms: number) => displayDate(ms);
  // start: the confirmed request (in the dialog, which shows its errors);
  // finish: the rest. Right after a sign-in that is enough on its own
  // (recentOk), there is nothing to ask.
  const confirmed = <T,>(start: (confirm: Confirm) => Promise<T>, finish: (started: T) => Promise<string>) => {
    if (!methods || methods.recentOk) return run("passkey", async () => await finish(await start({})));
    setNote({ text: "" });
    setConfirming(() => async (confirm: Confirm) => {
      const started = await start(confirm);
      run("passkey", async () => await finish(started)).catch(reportError);
      return t("Bestätigt", "Confirmed");
    });
  };
  const add = () =>
    confirmed(
      async (confirm) => await post<Parameters<typeof startRegistration>[0]["optionsJSON"]>("passkey-register-options", { confirm }),
      async (options) => {
        let response;
        try {
          response = await startRegistration({ optionsJSON: options });
        } catch {
          throw new AuthNotice(t("Passkey wurde nicht erstellt.", "The passkey was not created."));
        }
        const result = await post("passkey-register", { response, name: passkeyName(navigator.userAgent, navigator.maxTouchPoints) });
        listed(result);
        return t("Passkey erstellt", "Passkey added");
      },
    );
  // In the app: a one-time link for the system's sign-in sheet, which the
  // app opens; its answer comes as the event "flowplan:passkey".
  const addInApp = () =>
    confirmed(
      async (confirm) => await post<{ url: string }>("passkey-app-link", { confirm }),
      async ({ url }) => {
        const status = await waitForAppPasskey(window, () => nativeApp()?.addPasskey?.(url), APP_PASSKEY_WAIT_MS);
        // Whatever the answer, the list shows what is there now.
        try {
          listed(await post("passkeys"));
        } catch (cause) {
          if (status === "added") throw cause;
        }
        if (status === "added") return t("Passkey erstellt", "Passkey added");
        if (status === "failed") throw new AuthNotice(t("Passkey wurde nicht erstellt.", "The passkey was not created."));
        return "";
      },
    );
  // The desktop app: the link opens in the default browser; this window asks
  // the instance until the new passkey is there.
  const addInBrowser = () => {
    setChoosing(false);
    const known = new Set((passkeys ?? []).map((p) => p.id));
    return confirmed(
      async (confirm) => await post<{ url: string }>("passkey-app-link", { confirm }),
      async ({ url }) => {
        const opened = await Promise.resolve(desktopApp()?.addPasskeyInBrowser?.(url)).catch(() => false);
        if (opened !== true) throw new AuthNotice(t("Der Browser ließ sich nicht öffnen.", "The browser could not be opened."));
        const token = new URL(url).searchParams.get("token");
        stopWaiting.current = false;
        setWaitingBrowser(true);
        try {
          const result = await waitForDesktopPasskey(
            () =>
              post<DesktopPasskeyPoll & { passkeys: Passkey[] }>("passkey-app-status", { token }).then((r) => {
                setPasskeys(r.passkeys);
                return r;
              }),
            known,
            { cancelled: () => stopWaiting.current },
          );
          return result === "added" ? t("Passkey erstellt", "Passkey added") : "";
        } finally {
          setWaitingBrowser(false);
        }
      },
    );
  };
  const remove = (passkey: Passkey) =>
    run(`delete-${passkey.id}`, async () => {
      const result = await post("passkey-delete", { id: passkey.id });
      listed(result);
      return t("Passkey entfernt", "Passkey removed");
    });
  const count = passkeys?.length ?? 0;
  return (
    <>
      <SettingRow
        anchor="passkeys"
        label={t("Passkeys", "Passkeys")}
        description={
          desktopLink
            ? t(
                "Anmelden per Touch ID, Fingerabdruck oder Geräte-PIN – ohne Passwort. „Passkey hinzufügen“ erstellt ihn in deinem Browser: auf dem Mac im iCloud-Schlüsselbund, nutzbar auch in Safari und auf dem iPhone.",
                "Sign in with Touch ID, your fingerprint or your device PIN – no password needed. “Add a passkey” creates it in your browser: on a Mac in the iCloud Keychain, usable in Safari and on the iPhone too.",
              )
            : inApp === "sheet"
            ? t(
                "Anmelden per Face ID, Fingerabdruck oder Geräte-PIN – ohne Passwort. Der Passkey wird im Anmeldefenster des Systems erstellt und dort gespeichert (iCloud-Schlüsselbund, Google-Passwortmanager oder dein Passwortmanager).",
                "Sign in with Face ID, your fingerprint or your device PIN – no password needed. The passkey is created in the system's sign-in window and stored there (iCloud Keychain, Google Password Manager or your password manager).",
              )
            : inApp
            ? inApp === "open"
              ? t(
                  "In der App erstellst du Passkeys im Browser, wo sie gespeichert werden (iCloud-Schlüsselbund, Google-Passwortmanager oder dein Passwortmanager). Anmelden per Passkey geht danach auch in der App – über den Browser.",
                  "In the app you add passkeys in the browser, where they are stored (iCloud Keychain, Google Password Manager or your password manager). Signing in with a passkey then works in the app too – through the browser.",
                )
              : t(
                  "In der App erstellst du Passkeys im Browser: Öffne K-Note in Safari oder Chrome unter Einstellungen → Konto → Passkeys. Anmelden per Passkey geht danach auch in der App – über den Browser.",
                  "In the app you add passkeys in the browser: open K-Note in Safari or Chrome under Settings → Account → Passkeys. Signing in with a passkey then works in the app too – through the browser.",
                )
            : inBrowser
            ? t(
                "In der Desktop-App erstellst du Passkeys im Browser: Navigation → Im Browser öffnen zeigt diese Seite dort, dann „Passkey hinzufügen“. Anmelden per Passkey geht danach auch hier – über den Browser.",
                "In the desktop app you add passkeys in the browser: Navigation → Open in Browser shows this page there, then “Add a passkey”. Signing in with a passkey then works here too – through the browser.",
              )
            : supported
            ? t("Anmelden per Fingerabdruck, Gesicht oder Geräte-PIN – ohne Passwort.", "Sign in with your fingerprint, face or device PIN – no password needed.")
            : globalThis.window !== undefined && !window.isSecureContext
              ? // Plain http (#62): browsers offer passkeys only over HTTPS.
                t("Passkeys brauchen HTTPS – diese Instanz läuft ohne.", "Passkeys need HTTPS – this instance runs without it.")
              : t("Dieser Browser unterstützt keine Passkeys.", "This browser does not support passkeys.")
        }
      >
        <Note text={note.text} error={note.error} />
        {/* No "Keiner" next to the button that adds one (#577). */}
        {passkeys && count > 0 && <StatusBadge tone="ok">{count === 1 ? t("1 Passkey", "1 passkey") : t(`${count} Passkeys`, `${count} passkeys`)}</StatusBadge>}
        {inApp === "open" && (
          <button type="button" className="button" onClick={() => nativeApp()?.openInBrowser?.(`${window.location.origin}/#settings/account/passkeys`)}>
            <Plus size={16} aria-hidden /> {t("Im Browser hinzufügen", "Add in the browser")}
          </button>
        )}
        {desktopLink && waitingBrowser && (
          <>
            <span role="status" className="save-state gap-fixed-6 min-h-fixed-20">
              {t("Im Browser fortfahren …", "Continue in the browser …")}
            </span>
            <button type="button" className="button" onClick={() => {
                stopWaiting.current = true;
              }}>
              {t("Abbrechen", "Cancel")}
            </button>
          </>
        )}
        {desktopLink && !waitingBrowser && (
          <button
            type="button"
            className="button"
            disabled={!!busy}
            aria-expanded={inWindow ? choosing : undefined}
            aria-controls={inWindow ? "passkey-choice" : undefined}
            onClick={() => (inWindow ? setChoosing((open) => !open) : addInBrowser())}
          >
            <Plus size={16} aria-hidden /> {t("Passkey hinzufügen", "Add a passkey")}
          </button>
        )}
        {inApp === "sheet" && (
          <button type="button" className="button" disabled={!!busy} onClick={addInApp}>
            <Plus size={16} aria-hidden /> {t("Passkey hinzufügen", "Add a passkey")}
          </button>
        )}
        {supported && !inBrowser && !inApp && !desktopLink && (
          <button type="button" className="button" disabled={!!busy} onClick={add}>
            <Plus size={16} aria-hidden /> {t("Passkey hinzufügen", "Add a passkey")}
          </button>
        )}
      </SettingRow>
      {confirming && methods && (
        <StepUpDialog
          pending={{
            title: t("Passkey hinzufügen", "Add a passkey"),
            text: t(
              "Ein Passkey meldet dich an und bestätigt Änderungen an deinem Konto. Darum bestätigst du zuerst, dass du es bist.",
              "A passkey signs you in and confirms changes to your account. So you first confirm that it is you.",
            ),
            button: t("Weiter", "Continue"),
            run: confirming,
          }}
          methods={methods}
          onClose={() => setConfirming(null)}
          onDone={() => setConfirming(null)}
        />
      )}
      {desktopLink && inWindow && choosing && (
        <div id="passkey-choice" className="setting-row wide account-form" role="group" aria-label={t("Wo soll der Passkey liegen?", "Where should the passkey live?")}>
          <div className="account-form-actions flex flex-wrap gap-fixed-8">
            <button type="button" className="button primary" disabled={!!busy} onClick={addInBrowser}>
              {t("Im Schlüsselbund (iCloud)", "In the Keychain (iCloud)")}
            </button>
            <button
              type="button"
              className="button"
              disabled={!!busy}
              onClick={() => {
                setChoosing(false);
                return add();
              }}
            >
              {t("Nur in dieser App (Touch ID)", "Only in this app (Touch ID)")}
            </button>
          </div>
        </div>
      )}
      {count > 0 && (
        <div className="setting-row wide setting-sublist">
          <ul className="passkey-list display-grid gap-fixed-6 p-[0] [list-style:none]" aria-label={t("Deine Passkeys", "Your passkeys")}>
            {passkeys!.map((p) => (
              <li key={p.id}>
                <Fingerprint size={18} aria-hidden />
                <span>
                  {p.name}
                  <small>
                    {t("Erstellt", "Added")} {date(p.created_at)}
                    {p.last_used_at ? ` · ${t("zuletzt benutzt", "last used")} ${date(p.last_used_at)}` : ""}
                  </small>
                </span>
                <button type="button" className="icon-button" aria-label={t(`${p.name} entfernen`, `Remove ${p.name}`)} title={t("Entfernen", "Remove")} disabled={!!busy} onClick={() => remove(p)}>
                  <Trash size={16} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

// The e-mail address of an account with e-mail and password (#405): "E-Mail
// ändern …" asks for the new address and confirms the step like the other
// sensitive ones (password, passkey or code); a link to the new address
// makes the change. A pending change shows with "Abbrechen". Without e-mail
// on the instance the administration changes it.
type EmailChangeState = {
  available: boolean;
  mail: boolean;
  pending: { email: string; expires: number } | null;
  confirm: StepUpMethods;
};
const loadEmailChange = (signal: AbortSignal) => postStep<EmailChangeState>("email-change-status", undefined, signal);
export function EmailChangeRow() {
  const t = useT();
  const [state, setState] = useState<EmailChangeState | null>(null),
    [open, setOpen] = useState(false),
    [note, setNote] = useState<{ text: string; error?: boolean }>({ text: "" }),
    [busy, setBusy] = useState(false);
  useAbortableTask(loadEmailChange, { onSuccess: setState, onError: () => setState(null) });
  if (!state?.available) return null;
  const until = (ms: number) => displayDateTime(ms);
  const cancel = async () => {
    setBusy(true);
    setNote({ text: "" });
    try {
      const next = await postStep<Omit<EmailChangeState, "confirm">>("email-change-cancel");
      setState({ ...state, ...next });
      setNote({ text: t("Änderung abgebrochen.", "Change cancelled.") });
    } catch (e) {
      setNote({ text: authMessage(e), error: true });
    } finally {
      setBusy(false);
    }
  };
  const description = state.pending
    ? t(
        `Wartet auf Bestätigung: ${state.pending.email}. Der Link im Postfach dieser Adresse gilt bis ${until(state.pending.expires)}.`,
        `Waiting for confirmation: ${state.pending.email}. The link in that address's inbox is valid until ${until(state.pending.expires)}.`,
      )
    : state.mail
      ? t("Damit meldest du dich an. Eine neue Adresse bestätigst du mit einem Link, den K-Note an sie schickt.", "You sign in with it. You confirm a new address with a link K-Note sends to it.")
      : t("Diese Instanz versendet keine E-Mails – deine Adresse ändert die Administration für dich.", "This instance does not send e-mails – the administrators change your address for you.");
  return (
    <SettingRow anchor="email" label={t("E-Mail-Adresse", "E-mail address")} description={description}>
      <Note text={note.text} error={note.error} />
      {state.pending && (
        <button type="button" className="button" disabled={busy} onClick={cancel}>
          {t("Änderung abbrechen", "Cancel change")}
        </button>
      )}
      {state.mail && (
        <button
          type="button"
          className="button"
          onClick={() => {
            setNote({ text: "" });
            setOpen(true);
          }}
        >
          {t("E-Mail ändern …", "Change e-mail …")}
        </button>
      )}
      {open && (
        <StepUpDialog
          pending={{
            title: t("E-Mail-Adresse ändern", "Change e-mail address"),
            text: t(
              "K-Note schickt einen Link an die neue Adresse; sie gilt erst, wenn du ihn innerhalb von 24 Stunden öffnest. Deine bisherige Adresse bekommt einen Hinweis. Du bleibst angemeldet.",
              "K-Note sends a link to the new address; it applies once you open the link within 24 hours. Your current address gets a notice. You stay signed in.",
            ),
            button: t("Link senden", "Send link"),
            newEmail: true,
            run: async (confirm, extra) => {
              const next = await postStep<Omit<EmailChangeState, "confirm">>("email-change", { confirm, email: extra.email });
              setState({ ...state, ...next });
              return t(
                `Link an ${next.pending?.email || extra.email} gesendet – bitte dort bestätigen.`,
                `Link sent to ${next.pending?.email || extra.email} – please confirm it there.`,
              );
            },
          }}
          methods={state.confirm}
          onClose={() => setOpen(false)}
          onDone={(text) => {
            setOpen(false);
            setNote({ text });
          }}
        />
      )}
    </SettingRow>
  );
}
