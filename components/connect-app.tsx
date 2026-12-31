"use client";
// /oauth/authorize (#1862, lib/oauth.ts): an app such as ChatGPT asks to be
// connected. Written for people who never heard of that: who asks and where
// it leads, what it may do ("Nur lesen" unless they choose more), and how to
// end it. The app names itself as it likes, so its name is quoted as its own
// word and the address stands out instead; its logo is not shown at all.
//
// The decision goes out as JSON to Flowplan itself, which answers where to
// go on: no form is sent to another address (form-action stays 'self').
import { useState } from "react";
import { Desktop, GlobeSimple, SpinnerGap } from "@phosphor-icons/react";
import type { RequestProblem } from "@/lib/oauth";
import { AuthScreen, authRequest, type AuthFrame } from "./auth-screen";
import { useT } from "./i18n";

export type ConnectRequest = {
  name: string;
  // The host the app sends people back to; null: a program on their device.
  host: string | null;
  account: { id: string; name: string; email: string };
  request: Record<string, string>;
};
export type ConnectProblem = RequestProblem | "demo" | "moving";

export function ConnectApp({ name, host, account, request, ...frame }: AuthFrame & ConnectRequest) {
  const t = useT();
  const [scope, setScope] = useState<"read" | "write">("read"),
    [busy, setBusy] = useState<"" | "allow" | "refuse">(""),
    [error, setError] = useState("");
  const answer = async (approve: boolean) => {
    setBusy(approve ? "allow" : "refuse");
    setError("");
    try {
      const { redirect } = await authRequest<{ redirect: string }>(t, "/api/oauth/consent", { request, approve, scope, account: account.id });
      // Stays busy: the next page is on its way.
      window.location.assign(redirect);
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };
  const choices = [
    {
      value: "read" as const,
      label: t("Nur lesen", "Read only"),
      text: t("Suchen und Seiten, Datenbanken, Aufgaben, Dateien und Chats lesen. Die App ändert nichts.", "Search and read pages, databases, tasks, files and chats. The app changes nothing."),
    },
    {
      value: "write" as const,
      label: t("Lesen und schreiben", "Read and write"),
      text: t("Außerdem Seiten und Einträge erstellen, ändern und in den Papierkorb legen, Dateien hochladen und Chatnachrichten schreiben.", "Also create, change and trash pages and records, upload files and write chat messages."),
    },
  ];
  return (
    <AuthScreen
      {...frame}
      screen="connect-app"
      signedOut={false}
      title={t(`„${name}“ möchte auf Flowplan zugreifen`, `“${name}” would like to access Flowplan`)}
      intro={<p>{t(`Du bist angemeldet als ${account.name} (${account.email}).`, `You are signed in as ${account.name} (${account.email}).`)}</p>}
    >
      <div className="connect-app-from">
        {host ? <GlobeSimple size={22} aria-hidden /> : <Desktop size={22} aria-hidden />}
        <div>
          <span>{t("Danach geht es zurück zu", "Afterwards you return to")}</span>
          <strong data-connect-host="">{host ?? t("einem Programm auf diesem Gerät", "a program on this device")}</strong>
        </div>
        <p>
          {host
            ? t(
                "Den Namen hat die App selbst angegeben, Flowplan kann ihn nicht prüfen. Erlaube den Zugriff nur, wenn du die Verbindung gerade selbst gestartet hast und dieser Adresse vertraust.",
                "The app gave its name itself, Flowplan cannot check it. Allow access only if you have just started this connection yourself and trust this address.",
              )
            : t(
                "Den Namen hat das Programm selbst angegeben, Flowplan kann ihn nicht prüfen. Erlaube den Zugriff nur, wenn du die Verbindung gerade selbst auf diesem Gerät gestartet hast.",
                "The program gave its name itself, Flowplan cannot check it. Allow access only if you have just started this connection yourself on this device.",
              )}
        </p>
      </div>
      <fieldset className="connect-app-scope" disabled={!!busy}>
        <legend>{t("Was darf die App?", "What may the app do?")}</legend>
        {choices.map((c) => (
          <label key={c.value}>
            <input type="radio" name="scope" value={c.value} checked={scope === c.value} onChange={() => setScope(c.value)} />
            <span>
              <strong>{c.label}</strong>
              <small>{c.text}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="auth-screen-text">
        {t(
          "Die App sieht, was du in Flowplan sehen kannst, aber nichts von der Verwaltung. Was sie liest, geht an ihren Anbieter. Trennen kannst du sie jederzeit unter Einstellungen → API & KI-Assistenten.",
          "The app sees what you can see in Flowplan, but nothing of the administration. What it reads goes to its provider. You can disconnect it at any time under Settings → API & AI assistants.",
        )}
      </p>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <div className="connect-app-actions">
        <button type="button" className="button wide primary" disabled={!!busy} onClick={() => void answer(true)}>
          {busy === "allow" && <SpinnerGap className="spin" aria-hidden />} {t("Zugriff erlauben", "Allow access")}
        </button>
        <button type="button" className="button wide" disabled={!!busy} onClick={() => void answer(false)}>
          {busy === "refuse" && <SpinnerGap className="spin" aria-hidden />} {t("Ablehnen", "Decline")}
        </button>
      </div>
    </AuthScreen>
  );
}

// Nothing to decide: what is wrong and what to do. Never a way on to the
// app's address – it may be the very thing that is wrong.
export function ConnectAppProblem({ problem, detail, ...frame }: AuthFrame & { problem: ConnectProblem; detail?: string }) {
  const t = useT();
  const texts: Record<ConnectProblem, string> = {
    off: t("Diese Instanz lässt keine Apps per Anmeldung zu. Frag die Administration, oder nutze ein persönliches API-Token.", "This instance does not let apps connect by signing in. Ask your administrators, or use a personal API token."),
    demo: t("In der Demo lassen sich keine Apps verbinden.", "Apps cannot be connected in the demo."),
    moving: t("Diese Instanz zieht gerade um und nimmt keine Änderungen an.", "This instance is moving and accepts no changes at the moment."),
    "client-unknown": t("Flowplan kennt die App nicht, die hier anfragt, oder ihre Registrierung ist abgelaufen. Entferne Flowplan in der App und füge es neu hinzu.", "Flowplan does not know the app that is asking, or its registration has expired. Remove Flowplan in the app and add it again."),
    "client-unreachable": t("Die Angaben der App ließen sich nicht abrufen. Starte die Verbindung in der App noch einmal.", "The app's details could not be loaded. Start the connection in the app again."),
    "client-invalid": t("Die Angaben der App sind unvollständig oder ungültig. Das kann nur ihr Anbieter ändern.", "The app's details are incomplete or invalid. Only its provider can change that."),
    "client-busy": t("Zu viele Anfragen. Bitte warte eine Minute.", "Too many requests. Please wait a minute."),
    redirect: t("Die App will dich an eine Adresse schicken, die sie nicht angemeldet hat. Flowplan hat deshalb abgebrochen.", "The app wants to send you to an address it did not register. Flowplan has therefore stopped."),
    request: t("Die Anfrage der App ist unvollständig oder verlangt etwas, das Flowplan nicht anbietet. Starte die Verbindung in der App noch einmal.", "The app's request is incomplete or asks for something Flowplan does not offer. Start the connection in the app again."),
  };
  return (
    <AuthScreen {...frame} screen="connect-app" signedOut={false} title={t("Verbinden nicht möglich", "Cannot connect")} intro={<p>{texts[problem]}</p>}>
      {detail && (
        <p className="auth-screen-text">
          {t("Für den Anbieter der App: erwartet wird", "For the app's provider: expected is")} <code>{detail}</code>
        </p>
      )}
      <a className="button wide" href="/">
        {t("Zu Flowplan", "Go to Flowplan")}
      </a>
    </AuthScreen>
  );
}
