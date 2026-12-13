// What the documents module asks of the workspace search: the pages that match a
// question (`searchWorkspace`, `termMatches`), the index brought up to date before
// (`refreshSearchIndex`) and the saved collections of the query block (`listCollections`,
// `getCollection`, `evaluateQuery`). `search` sits above `documents`, so documents may
// not import it; the files of `search` that own these (modules/search/search-index.ts,
// collections.ts) register them when they load, and the wrappers below call what is
// registered. The registered types reach `SearchPort` by declaration merging, as in
// modules/ui/host-slots.ts, so this file imports no type from `search`.
// Calling one with nothing registered throws, never answers "nothing found". On
// globalThis because bundles may hold this module more than once (as in
// modules/platform/command-runner.ts).
export interface SearchPort {}
type Name = keyof SearchPort & string;

const OWNERS = {
  searchWorkspace: "@/modules/search/search-index",
  termMatches: "@/modules/search/search-index",
  refreshSearchIndex: "@/modules/search/search-index",
  listCollections: "@/modules/search/collections",
  getCollection: "@/modules/search/collections",
  evaluateQuery: "@/modules/search/collections",
} satisfies { [K in Name]: string };

const holder: typeof globalThis & { flowplanSearchPort?: Partial<SearchPort> } = globalThis;

export function registerSearchPort<K extends Name>(name: K, fn: SearchPort[K]): void {
  (holder.flowplanSearchPort ??= {})[name] = fn;
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const SEARCH_PORT_NOT_REGISTERED = "SEARCH_PORT_NOT_REGISTERED";
export class SearchPortNotRegisteredError extends Error {
  readonly code = SEARCH_PORT_NOT_REGISTERED;
  constructor(name: Name) {
    super(`The search function "${name}" is not registered: import "${OWNERS[name]}" before a page needs the workspace search (modules/platform/search-port.ts).`);
    this.name = "SearchPortNotRegisteredError";
  }
}

function registered<K extends Name>(name: K): SearchPort[K] {
  const fn = holder.flowplanSearchPort?.[name];
  if (!fn) throw new SearchPortNotRegisteredError(name);
  return fn;
}

export const searchWorkspace: SearchPort["searchWorkspace"] = async (...args) => await registered("searchWorkspace")(...args);
export const termMatches: SearchPort["termMatches"] = async (...args) => await registered("termMatches")(...args);
export const refreshSearchIndex: SearchPort["refreshSearchIndex"] = async (...args) => await registered("refreshSearchIndex")(...args);
export const listCollections: SearchPort["listCollections"] = async (...args) => await registered("listCollections")(...args);
export const getCollection: SearchPort["getCollection"] = async (...args) => await registered("getCollection")(...args);
export const evaluateQuery: SearchPort["evaluateQuery"] = async (...args) => await registered("evaluateQuery")(...args);
