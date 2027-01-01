"use client";
import { useT } from "./i18n";

// On the pages outside the app (sign-in, public forms, a request): why
// nothing works where JavaScript is off or blocked. The forms below it post
// to /api/auth/no-script, so nothing typed ends up in the address.
export function NoScriptNote() {
  const t = useT();
  return (
    <noscript>
      <p className="callout">{t("Diese Seite braucht JavaScript. Erlaube es in deinem Browser und lade sie neu.", "This page needs JavaScript. Allow it in your browser and reload the page.")}</p>
    </noscript>
  );
}
