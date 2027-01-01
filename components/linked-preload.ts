// The databases linked into a document (data-linked-database, components/
// linked-database.tsx) start loading with the document's data: their view's
// code and their first answer – before, both waited until the editor's code
// had loaded and drawn the block. The block takes the answer once.
import { apiWithTag } from "./ui";

const LINKED = /data-linked-database="([0-9a-f-]{36})"/g;
// At most this many blocks of a document are loaded ahead.
const MAX_BLOCKS = 4;
// An answer loaded ahead counts this long.
const FRESH_MS = 10_000;
const waiting = new Map<string, { at: number; answer: Promise<unknown> }>();

export const linkedUrl = (host: string, block: string, hostRow?: string) =>
  hostRow ? `/api/pages/${host}/rows/${hostRow}/linked/${block}` : `/api/pages/${host}/linked/${block}`;

export function linkedBlocks(html: string) {
  return [...new Set([...html.matchAll(LINKED)].map((m) => m[1]))].slice(0, MAX_BLOCKS);
}

// Returns whether the document has such blocks.
export function preloadLinked(host: string, html: string, loadView: () => Promise<unknown>, now = Date.now()) {
  if (!html.includes("data-linked-database")) return false;
  const blocks = linkedBlocks(html);
  if (!blocks.length) return false;
  void loadView().catch(() => {});
  for (const block of blocks) {
    const url = linkedUrl(host, block);
    const known = waiting.get(url);
    if (known && now - known.at < FRESH_MS) continue;
    const answer = apiWithTag(url);
    // Not taken (the block was not drawn): nobody waits for its failure.
    answer.catch(() => {});
    waiting.set(url, { at: now, answer });
  }
  return true;
}

// The answer loaded ahead for this block, once; null when there is none or
// it is too old.
export function takeLinked<T>(url: string, now = Date.now()): ReturnType<typeof apiWithTag<T>> | null {
  const known = waiting.get(url);
  waiting.delete(url);
  return known && now - known.at < FRESH_MS ? (known.answer as ReturnType<typeof apiWithTag<T>>) : null;
}
