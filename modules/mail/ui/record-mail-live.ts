"use client";
// The mails with a record's addresses, live from the person's unlocked
// mailboxes (#1439, modules/mail/ui/runtime.ts contactMails). Searched in
// this browser only; nothing goes to the server. While mail is locked (or
// not opened yet in this tab) the state says so and the record offers to
// unlock. The mail client's code is loaded only once it is unlocked.
import { useCallback, useState, useSyncExternalStore } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { mailAvailable, mailKnown, subscribeMailKnown } from "@/modules/mail/mail-known";
import type { ListedEnvelope } from "@/modules/mail/mail-app/inbox";

export type LiveMails =
  // No mail client for this person (or no addresses): nothing to show.
  | { state: "off" }
  // Mail is locked, or not opened in this tab yet.
  | { state: "locked" }
  // Unlocked, but no mailbox set up.
  | { state: "none" }
  | { state: "loading" }
  | { state: "ready"; envelopes: ListedEnvelope[]; failed: number }
  | { state: "error" };

type Found = { key: string; result: LiveMails };

async function searchMailboxes(addresses: string[], fresh: boolean): Promise<LiveMails> {
  const { currentMailRuntime } = await import("./runtime");
  const runtime = currentMailRuntime();
  if (runtime?.getSnapshot().phase === "none") return { state: "none" };
  if (!runtime || !runtime.unlocked) return { state: "locked" };
  if (!runtime.getSnapshot().accounts.length) return { state: "none" };
  const { envelopes, failed } = await runtime.contactMails(addresses, 30, fresh);
  return { state: "ready", envelopes, failed: failed.length };
}

export function useLiveMails(addresses: readonly string[], refresh = 0): LiveMails {
  const known = useSyncExternalStore(subscribeMailKnown, mailKnown, mailKnown);
  const available = useSyncExternalStore(subscribeMailKnown, mailAvailable, () => false);
  const key = addresses.join(",");
  const accounts = [...known.accounts].sort().join(",");
  const [found, setFound] = useState<Found | null>(null);
  const unlocked = known.state === "unlocked";
  const wanted = `${key}|${accounts}|${refresh}`;
  const search = useCallback(async (): Promise<Found | null> => {
    // Locked: what was found leaves this tab's memory with the keys.
    if (!unlocked || !key) return null;
    const result = await searchMailboxes(key.split(","), refresh > 0);
    // (`wanted` names the mailboxes too: another one searches again.)
    return { key: wanted, result };
  }, [unlocked, key, refresh, wanted]);
  useAbortableTask(search, {
    onSuccess: setFound,
    onError: (cause) => {
      console.warn("The mailboxes could not be searched", cause);
      setFound({ key: wanted, result: { state: "error" } });
    },
  });
  if (!key) return { state: "off" };
  if (known.state === "unlocked") return found?.key === wanted ? found.result : { state: "loading" };
  if (known.state === "loading") return { state: "loading" };
  return available ? { state: "locked" } : { state: "off" };
}
