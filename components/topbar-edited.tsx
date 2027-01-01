"use client";
// "Bearbeitet vor 6 Min." in the quiet top bar of a theme (switch topbar:
// "quiet", docs/specs/themes.md): when the open page last changed. Only in
// the browser (the server's clock would differ from the reader's); updated
// every minute.
import { useEffect, useState } from "react";
import { formatDateTime } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useLocale, useT } from "./i18n";
import { relativeTime } from "./home/format";

export function TopbarEdited({ updatedAt }: { updatedAt: string | null | undefined }) {
  const t = useT();
  const locale = useLocale();
  const [clock, setClock] = useState<number | null>(null);
  useEffect(() => {
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [updatedAt]);
  if (!updatedAt || clock === null) return null;
  const when = relativeTime(updatedAt, clock, locale);
  return (
    <span className="topbar-edited" title={formatDateTime(new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(updatedAt) ? updatedAt : updatedAt.replace(" ", "T") + "Z"), LOCALE_TAG)}>
      {t(`Bearbeitet ${when}`, `Edited ${when}`)}
    </span>
  );
}
