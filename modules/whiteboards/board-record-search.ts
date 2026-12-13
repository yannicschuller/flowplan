// "Seite verknüpfen" on a whiteboard (#1086) finds database records by
// their title as well, not only after picking their database first. The
// records come from the workspace search (GET /api/search?kind=row, as the
// "@" mention dialog finds them, modules/documents/ui/mention-picker.tsx): it leaves
// out what the reader may not read – records hidden by their own
// permissions, databases below a journal behind a PIN not entered, spaces
// the reader is not in – and records cannot live in end-to-end encrypted
// spaces at all. Here only the hits are shaped for the dialog: records
// only, each once, with their database's title as a hint and their icon.
// Client-safe.

// What the search answers for a hit (modules/search/search-index.ts SearchResult).
export type RecordSearchHit = { id: string; rowId?: string; kind?: string; title?: string; pageTitle?: string; icon?: string };
// A record as the dialog lists it; picking it inserts a record card.
export type BoardRecordHit = { pageId: string; rowId: string; title: string; database: string; icon: string };

export const BOARD_RECORD_HITS = 20;

export function boardRecordHits(found: readonly RecordSearchHit[], limit = BOARD_RECORD_HITS): BoardRecordHit[] {
  const seen = new Set<string>();
  const out: BoardRecordHit[] = [];
  for (const hit of found) {
    if (!hit?.rowId || !hit.id || (hit.kind && hit.kind !== "row") || seen.has(hit.rowId)) continue;
    seen.add(hit.rowId);
    out.push({ pageId: hit.id, rowId: hit.rowId, title: hit.title || "", database: hit.pageTitle || "", icon: hit.icon || "" });
    if (out.length >= limit) break;
  }
  return out;
}

// The search's address for a query, or null when there is nothing to ask.
export function boardRecordSearchUrl(workspaceId: string | undefined, query: string): string | null {
  const q = query.trim();
  if (!workspaceId || !q) return null;
  return `/api/search?${new URLSearchParams({ workspace: workspaceId, kind: "row", q: q.slice(0, 200) })}`;
}
