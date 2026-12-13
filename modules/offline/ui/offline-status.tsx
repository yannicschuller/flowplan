"use client";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
// Offline as a small icon at the end of the top bar (#296) instead of a
// full-width banner: tapping it opens the explanation. Screen readers still
// hear the change once (the status text below), without the banner taking
// the page's room while offline.
import { useRef, useState } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";

export function OfflineStatus() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const explanation = t(
    "Offline – du siehst den zuletzt gespeicherten Stand. Textänderungen werden später abgeglichen.",
    "Offline – you see the last saved state. Text changes are synced later.",
  );
  const target = open ? globalThis.document : null;
  useEventListener(target, "pointerdown", (event) => {
    if (event.target instanceof Node && !box.current?.contains(event.target)) setOpen(false);
  });
  useEventListener(target, "keydown", (event) => {
    if (event.key === "Escape") setOpen(false);
  });
  return (
    <span className="offline-tints above-sheet:relative ml-auto inline-flex flex-none items-center" ref={box}>
      <button
        type="button"
        className="icon-button offline-status-button text-offline-icon [background:var(--offline-bg)] hover-any:[background:var(--offline-bg-hover)] aria-expanded:[background:var(--offline-bg-hover)]"
        aria-label={t("Offline – Details", "Offline – details")}
        title={t("Offline", "Offline")}
        aria-expanded={open}
        aria-controls="offline-status-note"
        onClick={() => setOpen((value) => !value)}
      >
        <WifiSlash size={18} weight="bold" />
      </button>
      <span className="sr-only" role="status">
        {t("Offline", "Offline")}
      </span>
      {open && (
        <span
          className="offline-status-note absolute top-[calc(100%+0.375rem)] right-0 at-sheet:right-3 z-60 w-max max-w-[min(20rem,calc(100vw-1.5rem))] rounded-[0.5rem] border border-offline-border bg-offline-bg px-3 py-2 text-md leading-[1.4] text-offline-text shadow-offline-note"
          id="offline-status-note"
          role="note"
        >
          {explanation}
        </span>
      )}
    </span>
  );
}
