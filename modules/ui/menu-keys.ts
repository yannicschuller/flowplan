// Where the arrow keys, Home and End move the focus in a menu or a grid of
// options (#770, #771). Pure index arithmetic, so it can be tested without
// a browser; modules/ui/ui/menu-keys.ts applies it to the DOM.

// "vertical": Up and Down; "horizontal": Left and Right; "both": all four
// arrows step through the entries in order (a short menu laid out in rows).
export type MenuOrientation = "vertical" | "horizontal" | "both";

const forward = {
  vertical: ["ArrowDown"],
  horizontal: ["ArrowRight"],
  both: ["ArrowDown", "ArrowRight"],
} satisfies Record<MenuOrientation, string[]>;
const back = {
  vertical: ["ArrowUp"],
  horizontal: ["ArrowLeft"],
  both: ["ArrowUp", "ArrowLeft"],
} satisfies Record<MenuOrientation, string[]>;

// The entry a key moves to, wrapping around at both ends as in the page
// menu (modules/documents/ui/page-menu.tsx); null for any other key. With no entry
// focused yet (at = -1), forward starts at the first, back at the last.
export function nextMenuIndex(key: string, at: number, count: number, orientation: MenuOrientation = "vertical"): number | null {
  if (count <= 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (forward[orientation].includes(key)) return at < 0 ? 0 : (at + 1) % count;
  if (back[orientation].includes(key)) return at < 0 ? count - 1 : (at - 1 + count) % count;
  return null;
}

// The option a key moves to in a grid of `count` options laid out in rows of
// `columns`: Left and Right step one (across rows), Up and Down a row, Home
// and End to the first and last. The grid stops at its edges (no wrapping,
// as in the APG grid pattern); a row below that is shorter lands on its
// last option. null for any other key.
export function nextGridIndex(key: string, at: number, count: number, columns: number): number | null {
  if (count <= 0) return null;
  const cols = Math.max(1, Math.floor(columns));
  const from = Math.min(Math.max(at, 0), count - 1);
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "ArrowRight":
      return Math.min(count - 1, from + 1);
    case "ArrowLeft":
      return Math.max(0, from - 1);
    case "ArrowDown": {
      if (Math.floor(from / cols) === Math.floor((count - 1) / cols)) return from;
      return Math.min(count - 1, from + cols);
    }
    case "ArrowUp":
      return from - cols >= 0 ? from - cols : from;
    default:
      return null;
  }
}

// How many options sit in the first row of a grid, from their top edges
// (the grid lays itself out with auto-fill, so the count follows its width).
export function columnsFromTops(tops: number[]): number {
  if (!tops.length) return 1;
  let n = 1;
  while (n < tops.length && Math.abs(tops[n] - tops[0]) < 2) n++;
  return n;
}
