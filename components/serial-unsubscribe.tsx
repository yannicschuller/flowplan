"use client";
// The page behind the unsubscribe link of a serial mail (#1441,
// app/unsubscribe, lib/serial-mail.ts): the button ticks the record's
// unsubscribe checkbox, so the sender's later serial mails skip this
// address. Nothing happens before the button; nobody needs an account.
import { useState } from "react";
import { SpinnerGap } from "@phosphor-icons/react";
import { AuthScreen, type AuthFrame } from "./auth-screen";
import { useT } from "./i18n";
import { jsonPost, serverJson } from "@/lib/server-fetch";

export default function SerialUnsubscribe({ token, ...frame }: AuthFrame & { token: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    // The link itself was refused: pressing again would not help.
    [refused, setRefused] = useState(false),
    [done, setDone] = useState(false);
  const go = async () => {
    setBusy(true);
    setMessage("");
    try {
      await serverJson(t, "/api/mail/unsubscribe", { ...jsonPost({ token }), credentials: "omit" });
      setDone(true);
    } catch (e) {
      setMessage((e as Error).message);
      setRefused([400, 404, 410].includes((e as { status?: number }).status ?? 0));
    } finally {
      setBusy(false);
    }
  };
  const title = done ? t("Abgemeldet", "Unsubscribed") : t("Von diesen Mails abmelden", "Unsubscribe from these mails");
  // Nobody here needs an account, so there is no page to send them to.
  const wayOn = t("Öffne den ganzen Link aus der Mail noch einmal oder schreib dem Absender.", "Open the whole link from the e-mail again or write to the sender.");
  const intro = done
    ? t("Du bekommst diese Serienmails nicht mehr. Du kannst das Fenster schließen.", "You won't get these serial mails any more. You can close this window.")
    : !token
      ? `${t("Dieser Link ist unvollständig.", "This link is incomplete.")} ${wayOn}`
      : t("Mit dem Knopf meldest du diese Adresse von weiteren Serienmails dieses Absenders ab.", "The button unsubscribes this address from further serial mails of this sender.");
  return (
    <AuthScreen {...frame} screen="unsubscribe" title={title} intro={<p>{intro}</p>}>
      {!done && token ? (
        <>
          {message && (
            <div role="alert" className="error">
              {message} {refused && wayOn}
            </div>
          )}
          {!refused && (
            <button type="button" className="button wide primary" disabled={busy} onClick={() => void go()}>
              {busy ? <SpinnerGap className="spin" aria-hidden /> : null}
              {t("Abmelden", "Unsubscribe")}
            </button>
          )}
        </>
      ) : null}
    </AuthScreen>
  );
}
