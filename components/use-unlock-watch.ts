"use client";
// The open page behind a protection (#950) or a journal PIN shows its lock
// screen once the unlock ends – run out, "Sperren" in another tab, a
// request or the live channel refused – without a reload. The watch
// (components/unlock-watch.ts) is loaded only for such a page; `check`
// loads the page again.
import { useEffect, useRef } from "react";
import { flushOpenDocuments } from "@/lib/document-flush";
import { shieldWatch } from "@/lib/unlock-signal";

export function useUnlockWatch(data: Parameters<typeof shieldWatch>[0], check: () => Promise<unknown>) {
  const shield = shieldWatch(data);
  const latest = useRef(check);
  latest.current = check;
  useEffect(() => {
    if (!shield) return;
    const { keys, ids, until } = JSON.parse(shield) as { keys: string[]; ids: string[]; until: number | null };
    let stop: (() => void) | null = null,
      gone = false;
    void import("./unlock-watch")
      .then(({ watchUnlock }) => {
        if (!gone) stop = watchUnlock({ keys, ids, until, flush: flushOpenDocuments, check: () => latest.current() });
      })
      .catch(() => {});
    return () => {
      gone = true;
      stop?.();
    };
  }, [shield]);
}
