// "Rückgängig" for many records, pages or files (lib/undo.ts writes the steps): one
// command, undo.batch, instead of a request and a reload for each. Every
// step goes through the command that takes back a single one, with its
// own rights and version checks, all in one transaction. A step the server
// refuses – changed meanwhile, already restored – is left out and counted;
// the others are still undone.
import { z } from "zod";
import { transaction } from "./db";
import { HttpError } from "./auth";
import { UNDO_ACTIONS, UNDO_STEPS_MAX } from "./bulk-limits";
import { pagesChanged } from "./workspace-live";
import type { Identity } from "./types";

// lib/api.ts lazily (it imports this module).
const api = () => import("./api");
export const undoBatchInput = z.object({
  steps: z.array(z.object({ action: z.enum(UNDO_ACTIONS) }).catchall(z.unknown())).min(1).max(UNDO_STEPS_MAX),
});
const refused = (e: unknown): e is HttpError => e instanceof HttpError && [400, 403, 404, 409, 413, 423].includes(e.status);

export async function undoBatch(user: Identity, raw: unknown, afterCommit: (() => unknown)[]) {
  const { steps } = undoBatchInput.parse(raw);
  const { command } = await api();
  let done = 0,
    first: HttpError | null = null;
  for (const step of steps) {
    const later: (() => unknown)[] = [];
    try {
      // A savepoint: a step refused half way leaves nothing behind.
      await transaction(async () => await command(user, step, true, undefined, later), user);
    } catch (e) {
      if (!refused(e)) throw e;
      first ??= e;
      continue;
    }
    afterCommit.push(...later);
    done++;
  }
  if (!done) throw first!;
  // Those who have the pages open fetch them once all of it is there.
  afterCommit.push(() => pagesChanged(new Set(steps.flatMap((s) => (typeof s.pageId === "string" ? [s.pageId] : [])))));
  return { ok: true, done, skipped: steps.length - done, ...(first ? { reason: first.message } : {}) };
}
