"use client";
// Where "Show on a display" (#1479) opens in the app: the choice of the
// display, then the remote over the app until the presentation ends.
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { useT } from "../i18n";
import { loadView } from "../view-fallback";
import { SHOW_EVENT, setPresentDisplays, type ShowRequest } from "./show-on-display";

const PresentDialog = dynamic(() => loadView(() => import("./present-dialog").then((m) => ({ default: m.PresentDialog }))), { ssr: false });
const PresentRemote = dynamic(() => loadView(() => import("./present-remote").then((m) => ({ default: m.PresentRemote }))), { ssr: false });

export function PresentHost({ available }: { available: boolean }) {
  const t = useT();
  const overlay = useRef<HTMLDivElement>(null);
  const [request, setRequest] = useState<ShowRequest | null>(null),
    [running, setRunning] = useState<string | null>(null);
  useEffect(() => {
    setPresentDisplays(available);
    return () => setPresentDisplays(false);
  }, [available]);
  useEffect(() => {
    const show = (e: Event) => setRequest((e as CustomEvent<ShowRequest>).detail);
    window.addEventListener(SHOW_EVENT, show);
    return () => window.removeEventListener(SHOW_EVENT, show);
  }, []);
  // The remote covers the app: what lies under it takes no focus meanwhile,
  // and gets it back at the end.
  useEffect(() => {
    if (!running) return;
    const app = document.querySelector<HTMLElement>(".app-shell");
    const before = document.activeElement as HTMLElement | null;
    if (app) app.inert = true;
    overlay.current?.focus({ preventScroll: true });
    return () => {
      if (app) app.inert = false;
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [running]);
  const close = useCallback(() => setRequest(null), []);
  return (
    <>
      {request && (
        <PresentDialog
          request={request}
          onClose={close}
          onStart={(id) => {
            setRequest(null);
            setRunning(id);
          }}
        />
      )}
      {running &&
        createPortal(
          <div ref={overlay} className="present-remote-overlay" role="dialog" aria-modal="true" aria-label={t("Fernbedienung der Präsentation", "Presentation remote")} tabIndex={-1}>
            <PresentRemote id={running} onClose={() => setRunning(null)} />
          </div>,
          document.body,
        )}
    </>
  );
}
