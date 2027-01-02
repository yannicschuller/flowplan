"use client";
// Shows the records opened with openRecordOver() (components/record-over.ts,
// #2075) in their database's own dialog over the current screen
// (components/related-record.tsx): closing it or Back returns there.
import dynamic from "next/dynamic";
import { useEffect, useRef } from "react";
import { PHONE_MEDIA } from "@/lib/phone-media";
import { parsePageLocation } from "@/lib/page-location";
import { recordsOpenOver } from "@/lib/page-open-pref";
import { usePageOpen } from "@/lib/page-open-pref-client";
import { appCache, pageKey } from "@/lib/swr-cache";
import { RECORD_OVER, RECORD_OVER_CHANGED } from "./record-over";
import { loadView } from "./load-view";
import type { RecordData } from "./related-record";
import { useRelatedRecord, type RelatedTarget } from "./use-related-record";
import type { AiStatus } from "@/lib/ai/features";
import type { Page, User } from "@/lib/types";

const RelatedRecord = dynamic(() => loadView(() => import("./related-record").then((m) => m.RelatedRecord)), { ssr: false });

export function RecordOverHost(props: {
  onChanged: () => Promise<unknown>;
  onError: (message: string) => void;
  userId: string;
  members: User[];
  pages: Page[];
  ai?: AiStatus;
  favoriteRows?: { pageId: string; rowId: string; title: string }[];
}) {
  const { target, open, close, openInDatabase } = useRelatedRecord();
  const pref = usePageOpen();
  const prefRef = useRef(pref);
  prefRef.current = pref;
  const over = (data: RecordData) => !data.locked && !!data.database && recordsOpenOver(prefRef.current, data.database);
  const overRef = useRef(over);
  overRef.current = over;
  useEffect(() => {
    const show = (event: Event) => {
      const next = (event as CustomEvent<RelatedTarget>).detail;
      if (event.defaultPrevented || window.matchMedia(PHONE_MEDIA).matches) return;
      if (parsePageLocation(location.hash)?.pageId === next.pageId) return;
      // A kept copy says at once how the database opens its records; without
      // one the answer does (`stay` below).
      const kept = appCache().get<RecordData>(pageKey(next.pageId))?.value;
      if (kept && !overRef.current(kept)) return;
      event.preventDefault();
      open(next, document.activeElement instanceof HTMLElement ? document.activeElement : null);
    };
    window.addEventListener(RECORD_OVER, show);
    return () => window.removeEventListener(RECORD_OVER, show);
  }, [open]);
  // What shows the record behind it hears of changes once it is closed, or
  // later still: the last save can come after that.
  const touched = useRef(false);
  const shown = useRef(target);
  shown.current = target;
  useEffect(() => {
    if (target || !touched.current) return;
    touched.current = false;
    window.dispatchEvent(new Event(RECORD_OVER_CHANGED));
  }, [target]);
  const changed = () => {
    if (shown.current) touched.current = true;
    else window.dispatchEvent(new Event(RECORD_OVER_CHANGED));
    return props.onChanged();
  };
  if (!target) return null;
  return <RelatedRecord {...props} onChanged={changed} key={target.rowId} target={target} onClose={close} onOpenInDatabase={openInDatabase} stay={over} />;
}
