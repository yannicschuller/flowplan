"use client";
import { displayDateTime } from "@/modules/shared/display-date";
import { useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Wrench, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useInstanceNotices } from "./instance-notices";
import type { MaintenanceNotice } from "@/modules/admin/admin-ops";

// The banner above the page (Tailwind, unit U4+). `maintenance-banner` stays:
// the app shell's rules give the top bar under it no status-bar room
// (app/globals.css `.main > :is(…, .maintenance-banner, …) ~ .topbar`). On top
// of the page it takes the status bar's room itself, as that rule of the shell did.
const BANNER =
  "maintenance-banner flex items-center gap-2 py-1.5 pr-2.5 pl-4 bg-blue-light text-foreground text-md border-b border-b-border print:hidden [.main>&:first-child]:pt-[calc(0.5rem+var(--safe-top))]";
const HIDE = "inline-grid place-items-center flex-none size-6 p-0 border-none rounded-control bg-transparent text-muted-foreground cursor-pointer [&:hover]:bg-hover";

const dismissedKey = (n: MaintenanceNotice) => `flowplan-maintenance-dismissed:${n.start}:${n.end}`;

// The maintenance an administrator announced (Administration → Operations):
// a banner for everyone until the maintenance has ended. A new or changed
// notice reaches open tabs over the workspace's live stream, or by a slow
// poll while it is not live (modules/admin/ui/instance-notices.ts, #515).
export function MaintenanceBanner({ initial }: { initial: MaintenanceNotice | null }) {
  const t = useT();
  const notice = useInstanceNotices({ notice: initial }).notice;
  const [now, setNow] = useState(() => Date.now());
  const [dismissed, setDismissed] = useState(false);
  // Times in the reader's time zone and language: rendered in the browser only.
  const [mounted, setMounted] = useState(false);
  useSubscription(() => {
    setMounted(true);
    setNow(Date.now());
    try {
      if (notice) setDismissed(localStorage.getItem(dismissedKey(notice)) === "1");
    } catch {}
    // "Läuft" right when the maintenance starts, hidden right when it ends.
    const timers = (notice ? [notice.start, notice.end] : [])
      .map((at) => at - Date.now())
      .filter((left) => left > 0 && left <= 2 ** 31 - 1)
      .map((left) => setTimeout(() => setNow(Date.now()), left + 500));
    return () => timers.forEach(clearTimeout);
  }, [notice]);
  if (!mounted || !notice || dismissed || notice.end <= now) return null;
  const when = (ms: number) => displayDateTime(ms);
  const running = notice.start <= now;
  return (
    <div className={BANNER} role="status">
      <Wrench size={16} aria-hidden className="flex-none" />
      <span className="flex-1 min-w-0">
        <strong>{running ? t("Wartung läuft", "Maintenance in progress") : t("Geplante Wartung", "Scheduled maintenance")}</strong>{" "}
        {when(notice.start)} – {when(notice.end)}: {notice.message}
      </span>
      <button
        type="button"
        className={HIDE}
        aria-label={t("Hinweis ausblenden", "Hide notice")}
        title={t("Hinweis ausblenden", "Hide notice")}
        onClick={() => {
          setDismissed(true);
          try {
            localStorage.setItem(dismissedKey(notice), "1");
          } catch {}
        }}
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
