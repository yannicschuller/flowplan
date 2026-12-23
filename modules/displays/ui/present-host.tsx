"use client";
// Where "Show on a display" (#1479) opens in the app: the choice of the
// display, then the remote over the app until the presentation ends.
import { useCallback, useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { createPortal } from "react-dom";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useSubscription } from "@/modules/ui/ui/effects";
import { SHOW_EVENT, ShowOnDisplayEvent, setPresentDisplays, type ShowRequest } from "@/modules/ui/ui/show-on-display";

const PresentDialog = dynamic(() => loadView(() => import("./present-dialog").then((m) => ({ default: m.PresentDialog }))), { ssr: false });
const PresentRemote = dynamic(() => loadView(() => import("./present-remote").then((m) => ({ default: m.PresentRemote }))), { ssr: false });

export function PresentHost({ available }: { available: boolean }) {
  const [request, setRequest] = useState<ShowRequest | null>(null),
    [running, setRunning] = useState<string | null>(null);
  useSubscription(() => {
    setPresentDisplays(available);
    return () => setPresentDisplays(false);
  }, [available]);
  useWindowListener(SHOW_EVENT, (event) => {
    if (event instanceof ShowOnDisplayEvent) setRequest(event.request);
  });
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
