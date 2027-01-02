"use client";
// Runs what "Rückgängig" chose (lib/undo.ts): one command as it is, several
// records or pages as one (undo.batch, lib/undo-batch.ts) – so that taking
// back a change of 500 records is one request, as the change was. Until it is
// through a message stands; what could not be taken back is said, the rest
// is undone all the same.
import { inBatches } from "@/lib/batches";
import { UNDO_ACTIONS, UNDO_STEPS_MAX } from "@/lib/bulk-limits";
import { tr } from "@/lib/locale-tag";
import type { Command } from "@/lib/optimistic-commands";
import { serverMessage } from "@/lib/server-message";
import { dismissToast, showToast } from "./toast";
import { ApiError, deviceOffline } from "./ui";

// Shorter undos only say that they are done.
const SHOW_AFTER_MS = 400;
const batched = (command: Command) => (UNDO_ACTIONS as readonly unknown[]).includes(command.action);
type Answer = { skipped?: number; reason?: string } | null | undefined;

export async function runUndo(commands: Command[], send: (command: Command) => Promise<unknown>) {
  let message: number | undefined;
  const timer = setTimeout(() => {
    message = showToast({ text: tr("Wird zurückgenommen …", "Undoing …"), tone: "note", stays: true, duration: 10 * 60_000 });
  }, SHOW_AFTER_MS);
  let skipped = 0,
    refusal: unknown = null;
  try {
    // Offline, changes of records wait one by one (lib/offline-queue.ts).
    if (commands.length < 2 || deviceOffline() || !commands.every(batched)) for (const command of commands) await send(command);
    else
      await inBatches(commands, UNDO_STEPS_MAX, async (steps) => {
        try {
          const answer = (await send({ action: "undo.batch", steps })) as Answer;
          skipped += answer?.skipped ?? 0;
          if (answer?.reason) refusal ??= answer.reason;
        } catch (e) {
          // None of this part could be taken back; the next ones may.
          if (!(e instanceof ApiError) || e.status < 400 || e.status >= 500) throw e;
          skipped += steps.length;
          refusal ??= e;
        }
      });
    if (skipped && skipped === commands.length) throw refusal;
  } finally {
    clearTimeout(timer);
    if (message !== undefined) dismissToast(message);
  }
  const why = refusal instanceof Error ? refusal.message : serverMessage(typeof refusal === "string" ? refusal : "");
  showToast(
    skipped
      ? {
          text: tr("Rückgängig gemacht", "Undone"),
          detail: tr(`Bei ${skipped} hat es nicht geklappt: ${why}`, `${skipped} could not be undone: ${why}`),
          tone: "note",
          duration: 10_000,
        }
      : { text: tr("Rückgängig gemacht", "Undone") },
  );
}
