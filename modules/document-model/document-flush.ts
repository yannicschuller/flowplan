"use client";

type Flush = (movingRecord: boolean) => Promise<void>;
const flushers = new Map<Flush, { pageId: string; rowId?: string }>();

export function registerDocumentFlush(pageId: string, flush: Flush, rowId?: string) {
  flushers.set(flush, { pageId, rowId });
  return () => {
    flushers.delete(flush);
  };
}

export async function flushOpenDocuments(pageIds?: readonly string[], movingRowId?: string) {
  const selected = pageIds && new Set(pageIds);
  const pending: Promise<void>[] = [];
  for (const [flush, doc] of flushers) {
    if (selected && !selected.has(doc.pageId)) continue;
    // A database feed can have many editors open. Only the record being
    // converted needs to be ready, including any other panes showing it.
    if (movingRowId !== undefined && movingRowId !== doc.rowId) continue;
    pending.push(flush(movingRowId !== undefined));
  }
  await Promise.all(pending);
}
