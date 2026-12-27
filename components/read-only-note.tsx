"use client";
// "Nur lesen": in the top bar where the saving state is for everyone else,
// on every page its reader may only read. A page switched to read-only for
// all says so in its head (components/page-chrome.tsx).
import { useT } from "./i18n";

export function ReadOnlyNote() {
  const t = useT();
  return (
    <span className="read-only-note" title={t("Du darfst diese Seite lesen, aber nicht ändern.", "You may read this page, but not change it.")}>
      {t("Nur lesen", "Read only")}
    </span>
  );
}
