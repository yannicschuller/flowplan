"use client";
// Where "Show on a display" (#1479) opens in the app: the choice of the
// display, then the remote over the app. Left without ending, the
// presentation goes on: a small bar keeps it alive and leads back.
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { useT } from "../i18n";
import { loadView } from "../load-view";
import { markFocus, returnFocus } from "../dialog-focus";
import { topLayer } from "@/lib/back-layers";
import { PresentBar } from "./present-bar";
import { isPresenting, keepPresentation, keptPresentation, SHOW_EVENT, setPresentDisplays, type ShowRequest } from "./show-on-display";

const PresentDialog = dynamic(() => loadView(() => import("./present-dialog").then((m) => ({ default: m.PresentDialog }))), { ssr: false });
const PresentRemote = dynamic(() => loadView(() => import("./present-remote").then((m) => ({ default: m.PresentRemote }))), { ssr: false });

export function PresentHost({ available }: { available: boolean }) {
  const t = useT();
  const overlay = useRef<HTMLDivElement>(null);
  const [request, setRequest] = useState<ShowRequest | null>(null),
    [running, setRunning] = useState<string | null>(null),
    // Whether the remote covers the app, or only the bar is there.
    [open, setOpen] = useState(false);
  const run = useCallback((id: string | null, remote: boolean) => {
    keepPresentation(id);
    setRunning(id);
    setOpen(remote);
  }, []);
  // One this tab controlled before the page loaded.
  useEffect(() => {
    const kept = keptPresentation();
    if (kept) run(kept, false);
  }, [run]);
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
    if (!open) return;
    const app = document.querySelector<HTMLElement>(".app-shell");
    const el = overlay.current,
      before = markFocus(el);
    if (app) app.inert = true;
    el?.focus({ preventScroll: true });
    return () => {
      if (app) app.inert = false;
      returnFocus(before, el);
      // Opened from the bar: that is a new one now, with a new button.
      if (document.activeElement === document.body) document.querySelector<HTMLElement>(".present-bar button")?.focus({ preventScroll: true });
    };
  }, [open]);
  // One that has ended meanwhile (the remote says so) leaves no bar.
  const leave = useCallback(() => (isPresenting() ? setOpen(false) : run(null, false)), [run]);
  // Escape leaves the remote, and with it "back" (lib/back-layers.ts); a
  // dialog above it closes first, one below it (a record the presentation
  // was started from) stays.
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || topLayer() !== overlay.current) return;
      e.preventDefault();
      e.stopPropagation();
      leave();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open, leave]);
  const close = useCallback(() => setRequest(null), []);
  return (
    <>
      {request && (
        <PresentDialog
          request={request}
          onClose={close}
          onStart={(id) => {
            setRequest(null);
            run(id, true);
          }}
        />
      )}
      {running && !open && <PresentBar key={running} id={running} onOpen={() => setOpen(true)} onEnded={() => run(null, false)} />}
      {running &&
        open &&
        createPortal(
          <div ref={overlay} className="present-remote-overlay" role="dialog" aria-modal="true" aria-label={t("Fernbedienung der Präsentation", "Presentation remote")} tabIndex={-1}>
            <PresentRemote id={running} onClose={() => run(null, false)} onLeave={leave} />
          </div>,
          document.body,
        )}
    </>
  );
}
