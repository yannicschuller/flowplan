// A page reloaded while it still joined: the server may have let this tab in
// and not know that it went. Joining again as the same tab takes that place
// over at once, instead of asking about "another device". So does a join
// without an answer, tried again. Taken once, and soon.
// A duplicated tab copies the storage, and two tabs must never be the same
// one: the place is in there only from the page's going to the next page's
// start, and in memory while a page is open. Without the call code: the
// workspace's own bar (other-device-call.tsx) asks here, too.
import type { CallContext } from "@/lib/calls/rights";

const PLACE = "flowplan:call-place";
const PLACE_MS = 60_000;
// `reloaded`: from this tab's page before this one.
type Held = { place: string; client: string; at: number; reloaded?: boolean };
let held: Held | null = null;

function store() {
  try {
    if (held) sessionStorage.setItem(PLACE, JSON.stringify(held));
  } catch {}
}
function unstore() {
  try {
    sessionStorage.removeItem(PLACE);
  } catch {}
}
if (typeof window !== "undefined") {
  try {
    const stored = JSON.parse(sessionStorage.getItem(PLACE) ?? "null") as Held | null;
    if (typeof stored?.client === "string") held = { ...stored, reloaded: true };
  } catch {}
  unstore();
  window.addEventListener("pagehide", store);
  // The browser may have kept the page and show it again.
  window.addEventListener("pageshow", unstore);
}

const heldFor = (place: string) => (held?.place === place && Math.abs(Date.now() - held.at) < PLACE_MS ? held : null);
export const placeOf = (context: CallContext, userId: string) => `${context.kind}:${context.id}:${userId}`;
// `leaving`: from a "pagehide" listener, which may come after the one above.
export function keepPlace(place: string, client: string, leaving = false) {
  held = { place, client, at: Date.now() };
  if (leaving) store();
}
// Not for a join of this page without an answer: the place in the call may
// as well be another device's.
export const leftByReload = (place: string) => !!heldFor(place)?.reloaded;
export function takePlace(place: string): string | null {
  const client = heldFor(place)?.client ?? null;
  held = null;
  unstore();
  return client;
}
