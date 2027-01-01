// A page reloaded while it still joined: the server may have let this tab in
// and not know that it went. Joining again as the same tab takes that place
// over at once, instead of asking about "another device". Written only when
// the page goes or the join had no answer, and taken once, soon: a duplicated
// tab copies the storage, and two tabs must never be the same one. Without the
// call code: the workspace's own bar (other-device-call.tsx) reads it, too.
import type { CallContext } from "@/lib/calls/rights";

const PLACE = "flowplan:call-place";
const PLACE_MS = 60_000;
export const placeOf = (context: CallContext, userId: string) => `${context.kind}:${context.id}:${userId}`;
export function keepPlace(place: string, client: string) {
  try {
    sessionStorage.setItem(PLACE, JSON.stringify({ place, client, at: Date.now() }));
  } catch {}
}
export function keptPlace(place: string): string | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(PLACE) ?? "null") as { place?: unknown; client?: unknown; at?: unknown } | null;
    return kept?.place === place && typeof kept.client === "string" && Math.abs(Date.now() - Number(kept.at)) < PLACE_MS ? kept.client : null;
  } catch {
    return null;
  }
}
export function takePlace(place: string): string | null {
  const client = keptPlace(place);
  try {
    sessionStorage.removeItem(PLACE);
  } catch {}
  return client;
}
