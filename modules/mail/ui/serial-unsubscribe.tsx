"use client";
// The page behind the unsubscribe link of a serial mail (#1441,
// app/unsubscribe, modules/mail/serial-mail.ts): the button ticks the record's
// unsubscribe checkbox, so the sender's later serial mails skip this
// address. Nothing happens before the button; nobody needs an account.
import { useState } from "react";
import { SpinnerGap } from "@phosphor-icons/react";
import { z } from "zod";
import { AuthScreen, type AuthFrame } from "@/modules/auth/ui/auth-screen";
import { useT } from "@/modules/i18n/ui/i18n";

const errorAnswer = z.object({ error: z.string().optional() });

export default function SerialUnsubscribe({ token, ...frame }: AuthFrame & { token: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [done, setDone] = useState(false);
  const go = async () => {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/mail/unsubscribe", {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (!response.ok) {
        const answer = errorAnswer.safeParse(await response.json().catch(() => ({}))).data;
        throw new Error(answer?.error || t("Das hat nicht geklappt. Bitte später erneut versuchen.", "That didn't work. Please try again later."));
      }
      setDone(true);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const title = done ? t("Abgemeldet", "Unsubscribed") : t("Von diesen Mails abmelden", "Unsubscribe from these mails");
  const intro = done
    ? t("Du bekommst diese Serienmails nicht mehr. Du kannst das Fenster schließen.", "You won't get these serial mails any more. You can close this window.")
    : !token
      ? t("Dieser Link ist unvollständig.", "This link is incomplete.")
      : t("Mit dem Knopf meldest du diese Adresse von weiteren Serienmails dieses Absenders ab.", "The button unsubscribes this address from further serial mails of this sender.");
  return (
    <AuthScreen {...frame} screen="unsubscribe" title={title} intro={<p>{intro}</p>}>
      {!done && token ? (
        <>
          {message && (
            <div role="alert" className="error">
              {message}
            </div>
          )}
          <button type="button" className="button wide primary" disabled={busy} onClick={() => {
            go().catch(console.error);
          }}>
            {busy ? <SpinnerGap className="spin" aria-hidden /> : null}
            {t("Abmelden", "Unsubscribe")}
          </button>
        </>
      ) : null}
    </AuthScreen>
  );
}
