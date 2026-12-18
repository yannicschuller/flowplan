// How far a block handle reaches up and down on a touch screen (#1315).
//
// Since every block shows a faint handle there, handles of blocks close
// together (list items, a nested item below its parent) would lie over each
// other: a 44 px handle with an invisible area around it is taller than one
// line, and the later one in the page took the taps meant for the one above
// it. Each handle keeps its own line (its core, the 28 px drawn with a
// mouse) to itself; what it grows beyond that is cut where a neighbour
// begins: its box (up to 8 px each way, 44 px in all) never reaches into a
// neighbour's core, and its invisible area (up to 16 px each way) never over
// a neighbour's box. A handle with nobody close keeps the full size.
// The numbers are px; app/globals.css reads them as custom properties.

/** Half the drawn height of a handle: its core around the line's middle. */
export const HANDLE_CORE = 14;
/** How far the box grows beyond the core each way, with room for it. */
export const HANDLE_BOX = 8;
/** How far the area to hit reaches beyond the core each way, with room. */
export const HANDLE_AREA = 16;
/**
 * Handles whose left edges are closer than this share the same strip
 * (24 px wide, its area 20 px further left, a few px of slack for the
 * layouts that place it further from the text).
 */
export const HANDLE_STRIP = 56;

export type HandlePlace = { x: number; center: number };
export type HandleReach = { boxUp: number; boxDown: number; areaUp: number; areaDown: number };

const side = (gap: number) => {
  const box = Math.max(0, Math.min(HANDLE_BOX, gap - 2 * HANDLE_CORE));
  // The neighbour grows its box towards this one as far.
  const area = Math.max(box, Math.min(HANDLE_AREA, gap - 2 * HANDLE_CORE - box));
  return { box, area };
};

/** The reach of each handle (same order as `places`). */
export function handleReaches(places: HandlePlace[]): HandleReach[] {
  const order = places.map((_, i) => i).sort((a, b) => places[a].center - places[b].center);
  const above = new Array<number>(places.length).fill(Infinity),
    below = new Array<number>(places.length).fill(Infinity);
  // Beyond this, a neighbour cuts nothing.
  const far = 2 * HANDLE_CORE + HANDLE_BOX + HANDLE_AREA;
  for (let k = 0; k < order.length; k++) {
    const i = order[k];
    for (let m = k + 1; m < order.length; m++) {
      const j = order[m];
      const gap = places[j].center - places[i].center;
      if (gap > far) break;
      if (Math.abs(places[j].x - places[i].x) >= HANDLE_STRIP) continue;
      below[i] = Math.min(below[i], gap);
      above[j] = Math.min(above[j], gap);
    }
  }
  return places.map((_, i) => {
    const up = side(above[i]),
      down = side(below[i]);
    return { boxUp: up.box, boxDown: down.box, areaUp: up.area, areaDown: down.area };
  });
}
