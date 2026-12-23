"use client";
// Where "Show on a display" (#1479) opens in the app: the choice of the
// display, then the remote over the app until the presentation ends.
import { useCallback, useEffect, useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { createPortal } from "react-dom";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { SHOW_EVENT, setPresentDisplays, type ShowRequest } from "@/modules/ui/ui/show-on-display";

const PresentDialog = dynamic(() => loadView(() => import("./present-dialog").then((m) => ({ default: m.PresentDialog }))), { ssr: false });
const PresentRemote = dynamic(() => loadView(() => import("./present-remote").then((m) => ({ default: m.PresentRemote }))), { ssr: false });

export function PresentHost({ available }: { available: boolean }) {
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
          <div className="present-remote-overlay">
            <PresentRemote id={running} onClose={() => setRunning(null)} />
          </div>,
          document.body,
        )}
    </>
  );
}
