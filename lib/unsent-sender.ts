// Sends what waits on this device (#1561, lib/unsent.ts), page by page.
// Everything it sends may arrive twice without harm: Yjs changes merge by
// identity, handwriting by its strokes' ids (lib/ink/merge.ts). A note goes only when
// the server has what was read for it; written in meanwhile, it stays.
// Pure: requests, storage and time are handed in (components/unsent-send.ts).
import { dropIfUnchanged, isDue, refuse, unsentEntries, type Store, type UnsentEntry, type UnsentReason } from "./unsent";

// `wait`: not now, it stays as it was – with `all` (no answer, signed out,
// another account) the rest of this round waits too, otherwise the server
// failed at this one only. `empty`: nothing left to send.
export type SendResult = { done: true } | { empty: true } | { wait: true; all?: boolean } | { refused: UnsentReason };

export function reasonOf(status: number): UnsentReason | "wait" {
  if (status === 401 || status === 408 || status === 425 || status === 429 || status >= 500 || status === 0) return "wait";
  if (status === 423) return "locked";
  if (status === 404 || status === 410) return "gone";
  if (status === 403 || status === 409) return "readonly";
  if (status === 413) return "large";
  return "other";
}

export async function sendUnsent(options: {
  store: Store;
  userId: string;
  now: () => number;
  // Everything now, not only what is due ("Try again").
  force?: boolean;
  // Someone else sends it: an open editor of this tab, the offline queue.
  held: (entry: UnsentEntry) => boolean;
  send: (entry: UnsentEntry) => Promise<SendResult>;
  // The content may go (its note is gone).
  sent: (entry: UnsentEntry) => Promise<void> | void;
  stopped?: () => boolean;
}): Promise<{ sent: UnsentEntry[]; refused: (UnsentEntry & { reason: UnsentReason })[] }> {
  const { store, userId, now } = options;
  const result: Awaited<ReturnType<typeof sendUnsent>> = { sent: [], refused: [] };
  for (const listed of unsentEntries(store, userId)) {
    if (options.stopped?.()) break;
    // As it is now: an earlier request of this round took its time.
    const raw = store.getItem(listed.key);
    if (raw !== listed.raw || options.held(listed) || !(options.force || isDue(listed, now()))) continue;
    let answer: SendResult;
    try {
      answer = await options.send(listed);
    } catch {
      answer = { wait: true, all: true };
    }
    if ("wait" in answer) {
      if (answer.all) break;
      continue;
    }
    if ("refused" in answer) {
      // Told once, not at every try.
      if (listed.reason !== answer.refused) result.refused.push({ ...listed, reason: answer.refused });
      refuse(store, listed, answer.refused, now());
      continue;
    }
    if (!dropIfUnchanged(store, listed)) continue;
    if ("done" in answer) result.sent.push(listed);
    await options.sent(listed);
  }
  return result;
}

// One round at a time in this window. What asks meanwhile gets the round that
// runs – but "Jetzt senden" (`force`) sends everything, also what is not due:
// during a round of what is due it comes right after, never instead.
export function oneRound(run: (userId: string, force: boolean) => Promise<void>) {
  let current: { force: boolean; done: Promise<void> } | null = null;
  return (userId: string, force = false): Promise<void> => {
    if (current && (current.force || !force)) return current.done;
    const before = current?.done ?? Promise.resolve();
    const round = {
      force,
      done: before
        .then(() => run(userId, force))
        .catch(() => {})
        .finally(() => {
          if (current === round) current = null;
        }),
    };
    current = round;
    return round.done;
  };
}
