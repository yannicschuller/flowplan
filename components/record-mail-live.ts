"use client";
// The mails with a record's addresses, live from the person's unlocked
// mailboxes (#1439, components/mail/runtime.ts contactMails). Searched in
// this browser only; nothing goes to the server. While mail is locked (or
// not opened yet in this tab) the state says so and the record offers to
// unlock. The mail client's code is loaded only once it is unlocked.
import { useEffect, useState, useSyncExternalStore } from "react";
import { mailAvailable, mailKnown, subscribeMailKnown } from "@/lib/mail-known";
import type { ListedEnvelope } from "@/lib/mail-app/inbox";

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

export function useLiveMails(addresses: readonly string[], refresh = 0): LiveMails {
  const known = useSyncExternalStore(subscribeMailKnown, mailKnown, mailKnown);
  const available = useSyncExternalStore(subscribeMailKnown, mailAvailable, () => false);
  const key = addresses.join(",");
  const accounts = [...known.accounts].sort().join(",");
  const [found, setFound] = useState<{ key: string; result: LiveMails } | null>(null);
  const unlocked = known.state === "unlocked";
  useEffect(() => {
    // Locked: what was found leaves this tab's memory with the keys.
    if (!unlocked || !key) return setFound(null);
    let live = true;
    void import("./mail/runtime")
      .then(async ({ currentMailRuntime }) => {
        const runtime = currentMailRuntime();
        if (runtime?.getSnapshot().phase === "none") return { state: "none" } as LiveMails;
        if (!runtime || !runtime.unlocked) return { state: "locked" } as LiveMails;
        if (!runtime.getSnapshot().accounts.length) return { state: "none" } as LiveMails;
        const { envelopes, failed } = await runtime.contactMails(key.split(","), 30, refresh > 0);
        return { state: "ready", envelopes, failed: failed.length } as LiveMails;
      })
      .catch(() => ({ state: "error" }) as LiveMails)
      .then((result) => {
        if (live) setFound({ key: `${key}|${accounts}|${refresh}`, result });
      });
    return () => {
      live = false;
    };
  }, [unlocked, key, accounts, refresh]);
  if (!key) return { state: "off" };
  if (known.state === "unlocked") return found?.key === `${key}|${accounts}|${refresh}` ? found.result : { state: "loading" };
  if (known.state === "loading") return { state: "loading" };
  return available ? { state: "locked" } : { state: "off" };
}
