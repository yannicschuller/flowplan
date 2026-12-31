// Where the arrow keys, Home and End move the focus in a menu or a grid of
// options (#770, #771). Pure index arithmetic, so it can be tested without
// a browser; components/menu-keys.ts applies it to the DOM.

// "vertical": Up and Down; "horizontal": Left and Right; "both": all four
// arrows step through the entries in order (a short menu laid out in rows).
export type MenuOrientation = "vertical" | "horizontal" | "both";

const forward: Record<MenuOrientation, string[]> = {
  vertical: ["ArrowDown"],
  horizontal: ["ArrowRight"],
  both: ["ArrowDown", "ArrowRight"],
};
const back: Record<MenuOrientation, string[]> = {
  vertical: ["ArrowUp"],
  horizontal: ["ArrowLeft"],
  both: ["ArrowUp", "ArrowLeft"],
};

// The entry a key moves to, wrapping around at both ends as in the page
// menu (components/page-menu.tsx); null for any other key. With no entry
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

// The hour a key moves to in a calendar of days beside each other: Up and Down
// an hour, Left and Right the same hour of the day before or after, Home and
// End the first and last hour of the day. `hours` has how many hours each day
// takes (23 or 25 when the clocks change, 0 where nothing can be made). The
// grid stops at its edges; null for any other key.
export type HourSlot = { day: number; hour: number };
export function nextHourSlot(key: string, at: HourSlot, hours: number[]): HourSlot | null {
  const last = (hours[at.day] ?? 0) - 1;
  if (last < 0) return null;
  if (key === "Home") return { ...at, hour: 0 };
  if (key === "End") return { ...at, hour: last };
  if (key === "ArrowUp") return { ...at, hour: Math.max(0, at.hour - 1) };
  if (key === "ArrowDown") return { ...at, hour: Math.min(last, at.hour + 1) };
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  const step = key === "ArrowLeft" ? -1 : 1;
  let day = at.day + step;
  while (hours[day] === 0) day += step;
  return hours[day] ? { day, hour: Math.min(at.hour, hours[day] - 1) } : at;
}

// How many options sit in the first row of a grid, from their top edges
// (the grid lays itself out with auto-fill, so the count follows its width).
export function columnsFromTops(tops: number[]): number {
  if (!tops.length) return 1;
  let n = 1;
  while (n < tops.length && Math.abs(tops[n] - tops[0]) < 2) n++;
  return n;
}

// The entry that letters typed one after the other lead to in a list of
// choices, as in the browser's own lists: `typed` is what was typed so far,
// `labels` the entries (null: disabled). The search starts after the current
// entry for a first letter, at it while a word grows, and goes on at the
// top. The same letter again steps through the entries that start with it.
export function typedIndex(typed: string, at: number, labels: (string | null)[]): number | null {
  const word = typed.toLocaleLowerCase("de");
  if (!word) return null;
  const find = (text: string, from: number) => {
    for (let i = 0; i < labels.length; i++) {
      const n = (from + i + labels.length) % labels.length;
      if (labels[n]?.trimStart().toLocaleLowerCase("de").startsWith(text)) return n;
    }
    return null;
  };
  const letters = [...word];
  const found = find(word, letters.length > 1 ? Math.max(0, at) : at + 1);
  return found === null && letters.every((c) => c === letters[0]) ? find(letters[0], at + 1) : found;
}
