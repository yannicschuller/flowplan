// "Nach oben"/"Nach unten" and Alt/⌥ + ↑/↓ for a page in the sidebar's tree
// (#2033): where it stands among its siblings and which of them it goes past.
// Pure, no browser or Node APIs.
import type { Page } from "./types";

type Placed = Pick<Page, "id" | "space_id" | "parent_id" | "parent_row_id" | "archived_at" | "journal_date">;

// `pages`: what the tree is built from, in its order. Archived pages are not
// in it, and a journal's days stand by their date. null when there is nothing
// to move past. `at` counts from 0; `up` and `down` are the neighbours' ids.
export function pageSteps(pages: Placed[], id: string): { at: number; of: number; up?: string; down?: string } | null {
  const page = pages.find((p) => p.id === id);
  if (!page) return null;
  const siblings = pages.filter(
    (p) =>
      p.space_id === page.space_id &&
      (p.parent_id ?? null) === (page.parent_id ?? null) &&
      (p.parent_row_id ?? null) === (page.parent_row_id ?? null) &&
      !p.archived_at &&
      !p.journal_date,
  );
  const at = siblings.findIndex((p) => p.id === id);
  if (at < 0 || siblings.length < 2) return null;
  return { at, of: siblings.length, up: siblings[at - 1]?.id, down: siblings[at + 1]?.id };
}
