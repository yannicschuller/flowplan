"use client";
import { useHydrated } from "@tanstack/react-router";
import { checkShareResponse, publishingError, usePublishingAction } from "./publishing-action";
// The password of a protected share link (modules/publishing/share-access.ts). The right
// one sets a cookie for this link; the page then loads with its content.
import { useState, type FormEvent } from "react";
import { LockKey, SpinnerGap } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { PasswordInput } from "@/modules/ui/ui/password-input";

export function SharePasswordForm({ token, base = "share" }: { token: string; base?: "share" | "collect" }) {
  const t = useT();
  const hydrated = useHydrated();
  const { busy, begin, finish } = usePublishingAction(token);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password") || "");
    const signal = begin();
    if (!signal) return;
    setError("");
    try {
      const response = await fetch(`/api/${base}/${encodeURIComponent(token)}/unlock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await response.json();
      if (signal.aborted) return;
      checkShareResponse(response, data);
      if (!data?.ok) throw new Error();
      location.reload();
    } catch (e) {
      if (!signal.aborted) setError(publishingError(e, token, password));
      finish(signal);
    }
  };
  return (
    <form key={token} method="post" action="/api/auth/no-script" className="share-password-form" onSubmit={submit}>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <label>
        {t("Passwort", "Password")}
        <PasswordInput name="password" autoComplete="off" required maxLength={200} autoFocus />
      </label>
      <button className="button primary" disabled={!hydrated || busy}>
        {busy ? <SpinnerGap className="spin" /> : <LockKey size={17} />}
        {t("Öffnen", "Open")}
      </button>
    </form>
  );
}
