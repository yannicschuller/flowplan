"use client";
// Offline as a small icon at the end of the top bar (#296) instead of a
// full-width banner: tapping it opens the explanation. Screen readers still
// hear the change once (the status text below, with whether the last change
// reached the server, #1990), without the banner taking
// the page's room while offline. A drop of a moment (a tunnel) shows
// nothing: the icon waits a few seconds (lib/calm-offline.ts, #1354).
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import { calmOffline } from "@/lib/calm-offline";
import { offlineMessage } from "@/lib/save-status";
import { useT } from "./i18n";
import type { SaveStatusStore } from "./save-status-badge";
import { useBackLayer } from "./use-back-layer";

// `onBack`: online again after the icon showed (lib/back-online.ts).
// `saving`: the save state of the open document, where there is one;
// `waiting`: pages with changes only on this device (lib/unsent.ts).
export function OfflineStatus({ online, onBack, saving, waiting }: { online: boolean; onBack?: () => void; saving: SaveStatusStore | null; waiting: number }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const calm = useRef<ReturnType<typeof calmOffline> | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const c = calmOffline((value) => {
      setShown(value);
      if (value) return;
      setOpen(false);
      back.current?.();
    });
    calm.current = c;
    return () => {
      c.stop();
      calm.current = null;
    };
  }, []);
  useEffect(() => {
    calm.current?.update(online);
  }, [online]);
  const explanation = t(
    "Offline – du siehst den zuletzt gespeicherten Stand. Textänderungen werden später abgeglichen.",
    "Offline – you see the last saved state. Text changes are synced later.",
  );
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  useBackLayer(open, () => setOpen(false));
  // The live region stays in place (an empty one while online), so the
  // message arriving in it is announced once; going back online only
  // empties it, without an announcement.
  return (
    <>
      <span className="sr-only" role="status">
        {shown && <OfflineMessage saving={saving} waiting={waiting} />}
      </span>
      {shown && (
        <span className="offline-status" ref={box}>
          <button
            type="button"
            className="icon-button offline-status-button"
            aria-label={t("Offline – Details", "Offline – details")}
            title={t("Offline", "Offline")}
            aria-expanded={open}
            aria-controls="offline-status-note"
            onClick={() => setOpen((value) => !value)}
          >
            <WifiSlash size={18} weight="bold" />
          </button>
          {open && (
            <span className="offline-status-note" id="offline-status-note" role="note">
              {explanation}
            </span>
          )}
        </span>
      )}
    </>
  );
}

const none = () => () => undefined;
const nothing = () => null;
// On its own: it follows the save state only while offline.
function OfflineMessage({ saving, waiting }: { saving: SaveStatusStore | null; waiting: number }) {
  const t = useT();
  const status = useSyncExternalStore(saving?.subscribe ?? none, saving?.get ?? nothing, saving?.get ?? nothing);
  return <>{offlineMessage(status, waiting, t)}</>;
}
