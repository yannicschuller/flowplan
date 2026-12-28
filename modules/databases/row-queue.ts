// Changes of one record (#104) – from a table cell, a board card, the record
// dialog or the record as a page – go through one path per record: they run
// one after the other, and each carries the newest version of the record
// this tab knows. The server answers every such change with the record's
// version after it (`rowVersion`, modules/api/api.ts), so the next change does not
// depend on the reloaded page having arrived and been rendered yet: a quick
// second edit (the title, then the status) used to carry the version from
// before the first save and was refused as a conflict.
import { idempotencyKeyOf, keyed } from "@/modules/platform/idempotency-key";
import { z } from "zod";
import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import type { CommandRunner } from "@/modules/platform/command-runner";

type RowCommand = Parameters<CommandRunner>[1];

// Which property of a command holds the record's version: row.move and
// row.schedule carry the database's version in `version`.
const VERSION_KEYS = new Map<string, "version" | "rowVersion">([
  ["row.update", "version"],
  ["row.appearance", "version"],
  ["row.recurrence", "version"],
  ["row.repeat", "version"],
  ["row.detachOccurrence", "version"],
  ["row.move", "rowVersion"],
  ["row.schedule", "rowVersion"],
]);
export function rowVersionKey(body: RowCommand): "version" | "rowVersion" | null {
  const key = VERSION_KEYS.get(String(body.action));
  return key && isCellText(body.rowId) && isCellNumber(body[key]) ? key : null;
}

// One task after the other per record. `fresh` tells the task that another
// one ran before it.
export function createRowQueue() {
  const tails = new Map<string, Promise<void>>();
  return function run<T>(rowId: string, task: (fresh: boolean) => Promise<T>): Promise<T> {
    const previous = tails.get(rowId);
    const result = previous ? previous.then(() => task(true)) : task(false);
    const release = () => {
      if (tails.get(rowId) === tail) tails.delete(rowId);
    };
    const settled = () => queueMicrotask(release);
    const tail = result.then(settled, settled);
    tails.set(rowId, tail);
    return result;
  };
}

// The version to send: the newest of the one the change was made on, the
// one the shown data has and the one the server last answered with.
export function currentVersion(sent: number, ...known: (number | undefined)[]) {
  return known.reduce<number>((v, k) => (isCellNumber(k) && k > v ? k : v), sent);
}

// The version the server answered with, if it did (not for a change that
// waits offline).
export function answeredVersion(result: Awaited<ReturnType<CommandRunner>>): number | undefined {
  if ((!z.util.isObject(result) && !Array.isArray(result)) || !("rowVersion" in result)) return undefined;
  const v = result.rowVersion;
  return isCellNumber(v) && Number.isInteger(v) ? v : undefined;
}

const KEPT = new Set(["row.update", "row.create", "row.delete"]);
export type Unsent = { body: RowCommand; done: Promise<void> };
export function createRowChanges() {
  const queue = createRowQueue();
  // Per record: the version the server answered last.
  const answered = new Map<string, number>();
  // Records created with an id chosen in the browser (#608): their dialog
  // opens before the server has them. Whatever is done to such a record
  // meanwhile (its title, a property, a comment, deleting it) waits behind
  // its creation; a creation the server refused takes those along – they
  // are not sent (null), the record is gone.
  const creating = new Set<string>();
  const refused = new Set<string>();
  // Changes without an answer yet: those on their way and those waiting
  // behind them. When the window goes they are kept on the device
  // (modules/offline/ui/offline-queue.tsx) and sent again with the same key.
  const open = new Set<Unsent>();
  const track = <T>(body: RowCommand, go: () => Promise<T>): Promise<T> => {
    if (!KEPT.has(String(body.action))) return go();
    idempotencyKeyOf(body, true);
    const entry: Unsent = { body, done: Promise.resolve() };
    open.add(entry);
    const result = go();
    const over = () => {
      open.delete(entry);
    };
    entry.done = result.then(over, over);
    return result;
  };
  const changes = {
    // Sends `body` once the record's earlier changes are done, with the
    // newest version known by then. `shown` reads the version of the data
    // shown right now.
    run<T>(body: RowCommand, shown: () => number | undefined, send: (body: RowCommand) => Promise<T>): Promise<T | null> {
      const rowId = isCellText(body.rowId) ? body.rowId : null;
      if (body.action === "row.create" && rowId) {
        creating.add(rowId);
        return queue(rowId, async () => {
          try {
            return await send(body);
          } catch (e) {
            refused.add(rowId);
            throw e;
          } finally {
            creating.delete(rowId);
          }
        });
      }
      const key = rowVersionKey(body);
      if (!key || rowId === null) {
        if (!rowId || !creating.has(rowId)) return send(body);
        return queue(rowId, async () => (refused.has(rowId) ? null : send(body)));
      }
      return queue(rowId, async () => {
        if (refused.has(rowId)) return null;
        const seen = shown();
        let known = answered.get(rowId);
        // The shown data caught up (or someone else changed the record
        // since): it knows best from now on – also when the record's
        // version went back (a restored version of the database).
        if (known !== undefined && seen !== undefined && seen >= known) {
          answered.delete(rowId);
          known = undefined;
        }
        const original = body[key];
        const version = isCellNumber(original) ? currentVersion(original, seen, known) : original;
        // Still the same change: its key stays (modules/platform/idempotency-key.ts).
        const same = idempotencyKeyOf(body);
        const next = { ...body, [key]: version };
        const sent = version === body[key] ? body : same ? keyed(next, same) : next;
        try {
          const result = await send(sent);
          const now = answeredVersion(result);
          if (now !== undefined) answered.set(rowId, now);
          return result;
        } catch (e) {
          // A refusal: the next change starts from the shown data again.
          answered.delete(rowId);
          throw e;
        }
      });
    },
    // For tests and callers that learn a version elsewhere.
    known: (rowId: string) => answered.get(rowId),
    // The record's creation (#608) has not been answered yet.
    creating: (rowId: string) => creating.has(rowId),
    unsent: (): Unsent[] => [...open],
  };
  return { ...changes, run: <T>(...[body, shown, send]: Parameters<typeof changes.run<T>>) => track(body, () => changes.run(body, shown, send)) };
}

// One path for the whole tab: a record open in two views (the page and a
// split pane, a linked database) still saves one change after the other.
export const rowChanges = createRowChanges();
