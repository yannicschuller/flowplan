"use client";
// Opens an event of an iCal calendar (#1924, components/external-event.tsx)
// from the calendars that show it; the dialog loads when it is first needed.
import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import { loadView } from "./load-view";

const ExternalEvent = dynamic(() => loadView(() => import("./external-event")), { ssr: false });
export type ExternalEventItem = { calendar: string; key: string; day: string; title: string; start: string; end: string; timed: boolean; name: string; swatch: string };
export function useExternalEvent(workspaceId: string) {
  const [item, setItem] = useState<ExternalEventItem | null>(null);
  const [used, setUsed] = useState(false);
  const open = useCallback((next: ExternalEventItem) => {
    setUsed(true);
    setItem(next);
  }, []);
  return { open, dialog: used ? <ExternalEvent workspaceId={workspaceId} item={item} onClose={() => setItem(null)} /> : null };
}
