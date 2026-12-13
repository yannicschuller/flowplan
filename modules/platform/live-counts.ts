// What the live hubs hold, for the server metrics (modules/platform/server-metrics.ts):
// the documents someone has open live and the connections to them (members'
// editors and guests on share links), and the open workspace channels. The
// hubs keep their listeners on globalThis (modules/document-model/document-live.ts,
// modules/workspaces/workspace-live.ts), so platform reads them from there and
// imports neither: a hub that has not loaded in this process holds nothing.
type Listeners = Map<string, Set<unknown>>;
const hubs: typeof globalThis & {
  flowplanDocuments?: Listeners;
  flowplanDocumentPrefixes?: Listeners;
  flowplanWorkspaceLive?: { listeners: Set<unknown> };
} = globalThis;

export function liveHubCounts() {
  const documents = hubs.flowplanDocuments;
  const prefixes = hubs.flowplanDocumentPrefixes;
  let connections = 0;
  for (const set of documents?.values() ?? []) connections += set.size;
  for (const set of prefixes?.values() ?? []) connections += set.size;
  return { documents: documents?.size ?? 0, connections };
}

// What this hub holds (server metrics): open workspace channels.
export function workspaceLiveCount() {
  return hubs.flowplanWorkspaceLive?.listeners.size ?? 0;
}
