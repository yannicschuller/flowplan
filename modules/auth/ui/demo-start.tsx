"use client";
import { authRefusal } from "./auth-action";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useRef, useState } from "react";
import { ArrowRight, SpinnerGap } from "@phosphor-icons/react";
import { AuthScreen, type AuthFrame } from "./auth-screen";
import { useT } from "@/modules/i18n/ui/i18n";
import { serverMessage } from "@/modules/i18n/server-message";

// Starts a throwaway demo account right away and opens it; the button is
// there if starting fails.
export function DemoStart(frame: AuthFrame) {
  const t = useT();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const started = useRef(false);
  const start = useCallback(async () => {
    setBusy(true);
    setError("");
    const response = await fetch("/api/auth/trial", { method: "POST" });
    if (response.ok) return location.assign("/");
    const data = await response.json();
    setError(data?.error ? authRefusal(response.status, serverMessage(data.error)) : t("Die Demo konnte nicht starten.", "The demo could not start."));
    setBusy(false);
  }, [t]);
  const failed = useCallback(() => {
    setError(t("Die Demo konnte nicht starten.", "The demo could not start."));
    setBusy(false);
  }, [t]);
  const begin = useCallback(async () => {
    if (started.current) return;
    started.current = true;
    await start().catch(failed);
  }, [start, failed]);
  useAbortableTask(begin, { onError: failed });
  return (
    <AuthScreen
      {...frame}
      screen="demo"
      // The two lines of the heading as before, in one.
      title={`${t("Deine Demo", "Your demo")} ${t("wird vorbereitet.", "is being prepared.")}`}
      intro={
        <p>
          {t(
            "Ein eigener Arbeitsbereich mit Beispielen, ohne Konto. Er wird gelöscht, sobald du die Demo beendest.",
            "A workspace of your own with examples, without an account. It is deleted as soon as you end the demo.",
          )}
        </p>
      }
    >
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <button className="button primary wide" onClick={() => { start().catch(failed); }} disabled={busy}>
        {busy ? <SpinnerGap className="spin" /> : <ArrowRight />}
        {busy ? t("Demo wird vorbereitet …", "Preparing the demo …") : t("Demo starten", "Start the demo")}
      </button>
    </AuthScreen>
  );
}
