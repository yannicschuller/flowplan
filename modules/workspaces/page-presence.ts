// Who has a page open (the faces in the page's header, `present` of the
// page's answer): whoever asked for the page within the last PRESENT_MS.
//
// Kept in memory (#383): every page GET – the 10 s refresh of each open tab
// among them – wrote this to the database before, a write with its WAL
// commit that also emptied the read memo of every request in flight
// (modules/platform/read-memo.ts). Presence is short-lived and needs no history.
//
// Cluster mode (several instances on one PostgreSQL): what this instance
// saw stays in memory as well, and is written to the `presence` table at
// most every WRITE_EVERY ms per person and page, so the others see it; the
// table is read alongside. A single instance never touches the table.
//
// Several processes on one host (FLOWPLAN_PROCESSES, without cluster mode):
// no table either – what one process saw goes to the others over the bus
// ("presence"), at most every WRITE_EVERY ms per person and page, and they
// keep it in their memory alongside their own.
import { z } from "zod";
import { and, eq, gt, sql as dsql } from "drizzle-orm";
import { all, noteNamesRead, noteNamesWritten, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { presenceTable } from "@/modules/platform/db-schema/presence";
import { keepUntil } from "@/modules/platform/read-memo";
import { clusterMode } from "@/modules/platform/cluster/config";
import { onBus, publish } from "@/modules/platform/cluster/bus";
import { multiProcess } from "@/modules/platform/cluster/processes";

export const PRESENT_MS = 45_000;
const WRITE_EVERY = 15_000;

type Seen = Map<string, number>; // user id → last request (ms)
const runtime: typeof globalThis & { flowplanPagePresence?: Map<string, Seen>; flowplanPresenceWritten?: Map<string, number> } = globalThis;
const seenByPage = () => (runtime.flowplanPagePresence ??= new Map());
const written = () => (runtime.flowplanPresenceWritten ??= new Map());

// Drops what is older than the window (all pages now and then).
let lastSweep = 0;
function sweep(now: number) {
  if (now - lastSweep < PRESENT_MS) return;
  lastSweep = now;
  for (const [page, seen] of seenByPage()) {
    for (const [user, at] of seen) if (now - at > PRESENT_MS) seen.delete(user);
    if (!seen.size) seenByPage().delete(page);
  }
  for (const [key, at] of written()) if (now - at > PRESENT_MS) written().delete(key);
}

// Notes `userId` on the page as of `at`; true when they were not there.
function seenAt(pageId: string, userId: string, at: number, now: number) {
  sweep(now);
  const seen = seenByPage().get(pageId) ?? seenByPage().set(pageId, new Map()).get(pageId)!;
  const before = seen.get(userId);
  if (before !== undefined && before >= at) return false;
  seen.set(userId, at);
  // Someone new on the page: kept answers of the page are outdated
  // (modules/platform/kept-answers.ts); a renewal changes nothing they show.
  const arrived = before === undefined || now - before > PRESENT_MS;
  if (arrived) noteNamesWritten([presenceName(pageId)]);
  return arrived;
}
const shared: typeof globalThis & { flowplanPresenceBus?: boolean } = globalThis;
const presenceMessage = z.object({ p: z.string(), gone: z.unknown().optional() });
const presenceUpdate = z.object({ u: z.string(), at: z.union([z.number(), z.literal(Infinity)]) });
function listen() {
  if (shared.flowplanPresenceBus) return;
  shared.flowplanPresenceBus = true;
  onBus("presence", (payload) => {
    const m = presenceMessage.safeParse(payload).data;
    if (!m) return;
    if (m.gone) {
      seenByPage().delete(m.p);
      noteNamesWritten([presenceName(m.p)]);
      return;
    }
    const now = Date.now();
    // Never ahead of this process's clock (the same host: the same clock).
    const update = presenceUpdate.safeParse(payload).data;
    if (update && update.at > now - PRESENT_MS) seenAt(m.p, update.u, Math.min(update.at, now), now);
  });
}
if (multiProcess() && !clusterMode()) listen();

// The person asked for the page now.
export async function notePresence(pageId: string, userId: string, now = Date.now()) {
  seenAt(pageId, userId, now, now);
  const localPeers = !clusterMode() && multiProcess();
  if (!clusterMode() && !localPeers) return;
  const key = `${pageId}\u0000${userId}`;
  const last = written().get(key);
  if (last !== undefined && now - last < WRITE_EVERY) return;
  written().set(key, now);
  if (localPeers) {
    publish("presence", { p: pageId, u: userId, at: now });
    return;
  }
  await orm
    .insert(presenceTable)
    .values({ page_id: pageId, user_id: userId, seen: now })
    .onConflictDoUpdate({ target: [presenceTable.page_id, presenceTable.user_id], set: { seen: dsql`excluded.seen` } });
}

// Who asked for the page within the window: id and name, by id.
// `viewer`: who asks – their own presence is renewed by their own requests.
export async function pagePresence(pageId: string, now = Date.now(), viewer?: string): Promise<{ id: string; name: string }[]> {
  const since = now - PRESENT_MS;
  const ids = new Set<string>();
  // A kept answer of the page (modules/platform/kept-answers.ts) lasts while the same
  // people are here: until someone new comes or the first of the others
  // drops out.
  noteNamesRead([presenceName(pageId)]);
  let first = Infinity;
  for (const [user, at] of seenByPage().get(pageId) ?? [])
    if (at > since) {
      ids.add(user);
      if (user !== viewer) first = Math.min(first, at);
    }
  if (first !== Infinity) keepUntil(first + PRESENT_MS);
  if (clusterMode())
    for (const r of await orm.select({ user_id: presenceTable.user_id }).from(presenceTable).where(and(eq(presenceTable.page_id, pageId), gt(presenceTable.seen, since))))
      ids.add(r.user_id);
  if (!ids.size) return [];
  // Raw: the ids as one JSON parameter (sql.jsonValues()), not one per id.
  return await all<{ id: string; name: string }>(
    `SELECT id,name FROM users WHERE id IN ${sql.jsonValues()} ORDER BY id`,
    JSON.stringify([...ids]),
  );
}

// A deleted page: nobody is on it any more.
export function forgetPagePresence(pageId: string) {
  seenByPage().delete(pageId);
  noteNamesWritten([presenceName(pageId)]);
  if (!clusterMode() && multiProcess()) publish("presence", { p: pageId, gone: true });
}
const presenceName = (pageId: string) => `~presence:${pageId}`;
