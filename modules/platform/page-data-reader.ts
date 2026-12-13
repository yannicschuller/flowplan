// The reader of a page's whole answer that lower modules call back through:
// opening a database in a worker (modules/databases/page-open.ts) and a
// linked database's source (modules/databases/linked-databases.ts) need what
// pageData() (modules/api/page-data.ts) builds, but that composes every
// feature, so neither may import it – that was an upward layer violation.
// page-data.ts registers pageData here when it loads; every entry that
// reaches those two files loads it too (modules/api/api.ts re-exports it, the
// job worker, modules/api/worker-jobs.ts through api.ts, and the API handler
// through api.ts). Calling it with nothing registered throws, never answers
// an empty page. The reader's type comes from page-data.ts by declaration
// merging (as in modules/ui/host-slots.ts), so this file imports no type from
// above. On globalThis because bundles may hold this module more than once.

// Which of a database's records the app's answer holds (modules/databases/row-delta.ts).
export type PageRowsOptions = { rows?: "slim" | "window"; rowsSince?: string };

// Filled in by modules/api/page-data.ts: `read: typeof pageData`.
export interface PageDataSlot {}

const holder: typeof globalThis & { flowplanPageDataReader?: { read: PageDataSlot["read"] } } = globalThis;

export function registerPageDataReader(read: PageDataSlot["read"]): void {
  holder.flowplanPageDataReader = { read };
}

export const PAGE_DATA_READER_NOT_REGISTERED = "PAGE_DATA_READER_NOT_REGISTERED";
export class PageDataReaderNotRegisteredError extends Error {
  readonly code = PAGE_DATA_READER_NOT_REGISTERED;
  constructor() {
    super('Page data reader is not registered: import "@/modules/api/api" (or "@/modules/api/page-data") before a database opens in a worker or a linked database reads its source (modules/platform/page-data-reader.ts).');
    this.name = "PageDataReaderNotRegisteredError";
  }
}

export function registeredPageDataReader(): PageDataSlot["read"] {
  const registered = holder.flowplanPageDataReader;
  if (!registered) throw new PageDataReaderNotRegisteredError();
  return registered.read;
}
