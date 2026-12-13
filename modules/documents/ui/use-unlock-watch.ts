"use client";
// The open page behind a protection (#950) or a journal PIN shows its lock
// screen once the unlock ends – run out, "Sperren" in another tab, a
// request or the live channel refused – without a reload. The watch
// (modules/documents/ui/unlock-watch.ts) is loaded only for such a page; `check`
// loads the page again.
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useRef } from "react";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import { shieldWatch } from "@/modules/page-locks/unlock-signal";

export function useUnlockWatch(data: Parameters<typeof shieldWatch>[0], check: () => Promise<unknown>) {
  const shield = shieldWatch(data);
  const latest = useRef(check);
  useLayoutSync(() => { latest.current = check; }, [check]);
  useSubscription(() => {
    let stop: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    if (shield) {
      const { keys, ids, until } = JSON.parse(shield) as { keys: string[]; ids: string[]; until: number | null };
      const start = () => {
        import("./unlock-watch")
          .then(({ watchUnlock }) => {
            if (!gone) stop = watchUnlock({ keys, ids, until, flush: flushOpenDocuments, check: () => latest.current() });
          })
          .catch(() => {
            if (!gone) retry = setTimeout(start, 3000);
          });
      };
      start();
    }
    return () => {
      gone = true;
      clearTimeout(retry);
      stop?.();
    };
  }, [shield]);
}
