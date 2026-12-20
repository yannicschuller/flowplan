"use client";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useSubscription } from "@/modules/ui/ui/effects";
// Offline as a small icon at the end of the top bar (#296) instead of a
// full-width banner: tapping it opens the explanation. Screen readers still
// hear the change once (the status text below), without the banner taking
// the page's room while offline. A drop of a moment (a tunnel) shows
// nothing: the icon waits a few seconds (modules/offline/calm-offline.ts, #1354).
import { useRef, useState } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import { calmOffline } from "@/modules/offline/calm-offline";
import { useT } from "@/modules/i18n/ui/i18n";

export function OfflineStatus({ online }: { online: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const calm = useRef<ReturnType<typeof calmOffline> | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  // One calm for the component's life (its start counts for the grace);
  // every change of the connection goes to it. Stopping between two changes
  // drops nothing: after a change back online no timer is pending.
  useSubscription(() => {
    const c = (calm.current ??= calmOffline((value) => {
      setShown(value);
      if (!value) setOpen(false);
    }));
    c.update(online);
    return () => c.stop();
  }, [online]);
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
  // The live region stays in place (an empty one while online), so the
  // word "Offline" arriving in it is announced once; going back online
  // only empties it, without an announcement.
  return (
    <>
      <span className="sr-only" role="status">
        {shown ? t("Offline", "Offline") : ""}
      </span>
      {shown && (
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
      )}
    </>
  );
}
