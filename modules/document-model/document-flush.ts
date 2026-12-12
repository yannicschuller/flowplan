"use client";

const flushers = new Map<() => Promise<void>, string>();

export function registerDocumentFlush(pageId: string, flush: () => Promise<void>) {
  flushers.set(flush, pageId);
  return () => {
    flushers.delete(flush);
  };
}

export async function flushOpenDocuments(pageIds?: readonly string[]) {
  const selected = pageIds && new Set(pageIds);
  const pending: Promise<void>[] = [];
  for (const [flush, pageId] of flushers) {
    if (!selected || selected.has(pageId)) pending.push(flush());
  }
  await Promise.all(pending);
}
