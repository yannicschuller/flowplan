"use client";
// The open page behind a protection (#950) or a journal PIN shows its lock
// screen once the unlock ends – run out, "Sperren" in another tab, a
// request or the live channel refused – without a reload. The watch
// (modules/documents/ui/unlock-watch.ts) is loaded only for such a page; `check`
// loads the page again.
import { z } from "zod";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useEffectEvent } from "react";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import { shieldWatch } from "@/modules/page-locks/unlock-signal";

export function useUnlockWatch(data: Parameters<typeof shieldWatch>[0], check: () => Promise<void>) {
  const shield = shieldWatch(data);
  const checkNow = useEffectEvent(check);
  useSubscription(() => {
    let stop: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    if (shield) {
      const { keys, ids, until } = z.object({ keys: z.array(z.string()), ids: z.array(z.string()), until: z.number().nullable() }).parse(JSON.parse(shield));
      const start = () => {
        import("./unlock-watch")
          .then(({ watchUnlock }) => {
            if (!gone) stop = watchUnlock({ keys, ids, until, flush: flushOpenDocuments, check: () => checkNow() });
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
