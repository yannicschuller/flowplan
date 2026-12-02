import type { CursorPeer } from "./cursor-protocol";

// #418: typing with others sent two requests per keystroke – the cursor
// (/api/presence, lib/collaboration-cursors.ts; guests lib/guest-cursors.ts)
// and the save (document.sync, components/editor.tsx; guests "live",
// components/shared-live.ts). A cursor about to go out while a save is due
// rides along with the save instead: the save is never held back for it,
// the cursor waits at most for that save (or RIDE_FALLBACK_MS, then it goes
// alone), and the save's answer brings the others' cursors (`peers`; none:
// an older server or no presence – the cursor goes alone at once).
// Both sides meet under the editor's client id.
export type Ride = { presence: unknown; done: (peers: CursorPeer[] | null) => void };
// A save due within this time counts as pending.
export const RIDE_WINDOW_MS = 120;
export const RIDE_FALLBACK_MS = 300;
const saves = new Map<string, () => number>();
const riders = new Map<string, () => Ride | null>();
function register<T>(map: Map<string, T>, id: string, value: T) {
  map.set(id, value);
  return () => {
    if (map.get(id) === value) map.delete(id);
  };
}
// The save side: when its next save goes out (Infinity: none due).
export const registerSave = (id: string, due: () => number) => register(saves, id, due);
// The cursor side: hands over its request when one is waiting.
export const registerRider = (id: string, take: () => Ride | null) => register(riders, id, take);
export const savePending = (id: string, now = Date.now()) => (saves.get(id)?.() ?? Infinity) <= now + RIDE_WINDOW_MS;
export const takeRide = (id: string) => riders.get(id)?.() ?? null;
