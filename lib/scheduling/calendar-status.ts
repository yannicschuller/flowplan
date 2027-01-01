// The chat's automatic status from calendars: "Im Termin bis 15:00" while a
// busy time of the person is running – a meeting they organise or accepted,
// an event of a connected calendar (Google, Microsoft 365, CalDAV) or a
// timed record of a Flowplan calendar naming them – and "Abwesend bis …"
// during an out-of-office event (lib/scheduling/freebusy.ts reads them all).
// Only the state and its end leave the server, never a title. Whoever keeps
// their busy times out of finding a time (users.freebusy_off) shows none of
// it; a status set by hand wins (lib/chat-presence.ts applyAutoStatus).
//
// Computed when presence is read: the blocks of the workspace's people
// around now are kept for CACHE_MS per workspace, so the polls of many
// tabs read the database once – also those that arrive while it is being
// read; the state at `now` comes from them.
import { all, inTransaction, sql } from "../db";
import { busyOfPeople, mergeBlocks, type Block, type PersonBusy } from "./freebusy";

export type AutoStatus = { kind: "meeting" | "out"; until: number };
const DAY = 86_400_000;
export const CACHE_MS = 60_000;
// How far ahead an end is looked for (a long holiday ends at most here).
const AHEAD_MS = 31 * DAY;

// The end of the run of blocks around `now` (touching ones count as one).
function runningUntil(blocks: Block[], now: number) {
  const merged = mergeBlocks(blocks, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
  const hit = merged.find(([s, e]) => s <= now && now < e);
  return hit ? hit[1] : null;
}
// The state at `now`: out of office first, then busy. Pure.
export function statusAt(person: PersonBusy | undefined, now: number): AutoStatus | null {
  if (!person) return null;
  const out = runningUntil(person.out, now);
  if (out !== null) return { kind: "out", until: out };
  const busy = runningUntil(person.busy, now);
  return busy !== null ? { kind: "meeting", until: busy } : null;
}

type Cached = { at: number; key: string; people: Promise<Map<string, PersonBusy>> };
const cache = ((globalThis as { flowplanCalendarStatus?: Map<string, Cached> }).flowplanCalendarStatus ??= new Map());
export const forgetCalendarStatus = () => cache.clear();

async function readBusy(workspaceId: string, userIds: string[], now: number) {
  const sharing = (
    await all<{ id: string }>(`SELECT id FROM users WHERE id IN ${sql.jsonValues()} AND freebusy_off=0 AND disabled=0`, JSON.stringify(userIds))
  ).map((r) => r.id);
  // From a day back (a running all-day event), so the run's end is right.
  return await busyOfPeople(sharing, workspaceId, now - DAY, now + AHEAD_MS, { rule: "attending" });
}

// The automatic state of those of these people (of the workspace) who share
// their busy times.
export async function calendarStatuses(workspaceId: string, userIds: string[], now = Date.now()): Promise<Map<string, AutoStatus>> {
  const out = new Map<string, AutoStatus>();
  if (!userIds.length) return out;
  const key = userIds.join(",");
  // A transaction's own reading is not shared, and it does not wait for one
  // outside of it: on SQLite each would wait for the other's end.
  const own = inTransaction();
  let entry = own ? undefined : cache.get(workspaceId);
  if (!entry || entry.key !== key || now - entry.at > CACHE_MS || now < entry.at) {
    const reading: Cached = { at: now, key, people: readBusy(workspaceId, userIds, now) };
    entry = reading;
    if (!own) {
      cache.set(workspaceId, reading);
      // Not read: the next one asks again.
      reading.people.catch(() => cache.get(workspaceId) === reading && cache.delete(workspaceId));
      if (cache.size > 500) for (const [k, v] of cache) if (now - v.at > CACHE_MS) cache.delete(k);
    }
  }
  for (const [id, person] of await entry.people) {
    const state = statusAt(person, now);
    if (state) out.set(id, state);
  }
  return out;
}
