"use client";
// "Nur lesen": in the top bar where the saving state is for everyone else,
// on every page its reader may only read. A page switched to read-only for
// all says so in its head (components/page-chrome.tsx). On phones it is an
// eye (the words for screen readers), so that the page's name has room.
import { Eye } from "@phosphor-icons/react";
import { useT } from "./i18n";

export function ReadOnlyNote() {
  const t = useT();
  return (
    <span className="read-only-note" title={t("Du darfst diese Seite lesen, aber nicht ändern.", "You may read this page, but not change it.")}>
      <Eye size={18} aria-hidden="true" />
      <span className="read-only-word">{t("Nur lesen", "Read only")}</span>
    </span>
  );
}
