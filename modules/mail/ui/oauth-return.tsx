"use client";
// The window the mail providers return to after signing in (src/routes/mail.oauth.tsx):
// hands the code and state to the mail client's tab (BroadcastChannel,
// same origin only), removes them from the address and closes.
import { useEffect, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { OAUTH_CHANNEL } from "./oauth-popup";

export default function MailOAuthReturn() {
  const t = useT();
  const [state, setState] = useState<"working" | "done" | "failed">("working");
  useEffect(() => {
    const params = new URLSearchParams(location.search || location.hash.slice(1));
    const message = { state: params.get("state") || "", code: params.get("code") || "", error: params.get("error") || "" };
    // Out of the address bar and the history at once.
    history.replaceState(null, "", location.pathname);
    if (!message.state) {
      setState("failed");
      return;
    }
    try {
      const channel = new BroadcastChannel(OAUTH_CHANNEL);
      channel.postMessage(message);
      channel.close();
      setState(message.code ? "done" : "failed");
      setTimeout(() => window.close(), 300);
    } catch {
      setState("failed");
    }
  }, []);
  return (
    <main className="mail-oauth-return">
      <p role="status">
        {state === "working"
          ? t("Anmeldung wird übergeben …", "Handing over the sign-in …")
          : state === "done"
            ? t("Anmeldung abgeschlossen. Du kannst dieses Fenster schließen.", "Signed in. You can close this window.")
            : t("Die Anmeldung wurde abgebrochen. Du kannst dieses Fenster schließen.", "Sign-in was cancelled. You can close this window.")}
      </p>
    </main>
  );
}
