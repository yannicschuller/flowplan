// Which blocks an editor's schema knows (#1955). A window that stayed open
// across an update runs the older editor on the newer document. Yjs merges
// what comes in, but the editor's binding deletes every element its schema
// refuses – and sends that deletion to everyone: a layout with four columns
// vanished, with its text, as soon as an older window received it
// (tests/columns-older-editor.test.ts), and columns inside columns were
// flattened by the first change made there. So the server never gives such a
// document to an editor that does not say it knows them:
//
// - every request of the app carries FORMAT_HEADER (the live channel and
//   share links the parameter "format"); a browser without it is an older one
// - for a document that holds newer blocks it gets a 409 with
//   OLDER_EDITOR instead of the text (GET /api/pages/…, document.sync,
//   row.document.sync, share links), and the live channel says "check"
//   instead of passing the change on. Its own unsent text stays on the
//   device and is merged after the reload (components/unsent-rescue.ts)
// - this editor keeps its text on the device under a name older ones do not
//   open (documentStoreName): two windows of one browser share IndexedDB.
//
// The next block or schema change an older editor would delete: raise
// DOCUMENT_FORMAT and count it in newerLayouts().
// Client-safe; the server's side is lib/document-format-guard.ts.
export const DOCUMENT_FORMAT = 3;
export const FORMAT_HEADER = "X-Flowplan-Document-Format";
export const formatHeaders = { [FORMAT_HEADER]: String(DOCUMENT_FORMAT) };
export const knowsFormat = (value: unknown) => Number(value) >= DOCUMENT_FORMAT;

// How much of a stored document (sanitized HTML) older editors do not know:
// - format 2: layouts with more than three columns (or only one, left when
//   two people each removed one), or columns inside columns;
// - format 3: library blocks (#1980).
export function newerLayouts(html: string | null | undefined): number {
  if (!html || !(html.includes("data-columns") || html.includes("data-library-nav"))) return 0;
  let found = 0;
  const open: { layout: boolean; columns: number }[] = [];
  let layouts = 0;
  for (const [, end, attributes] of html.matchAll(/<(\/?)div\b((?:"[^"]*"|'[^']*'|[^'">])*)>/g)) {
    if (end) {
      const closed = open.pop();
      if (!closed?.layout) continue;
      layouts--;
      if (layouts > 0 || closed.columns < 2 || closed.columns > 3) found++;
      continue;
    }
    // The names only, not the same words inside a value.
    const names = attributes.replace(/"[^"]*"|'[^']*'/g, "");
    if (/\sdata-library-nav(?=[\s=]|$)/.test(names)) found++;
    const parent = open.at(-1);
    if (parent?.layout && /\sdata-column(?=[\s=]|$)/.test(names)) parent.columns++;
    const layout = /\sdata-columns(?=[\s=]|$)/.test(names);
    if (layout) layouts++;
    open.push({ layout, columns: 0 });
  }
  return found;
}

// The editor's store of a document on the device (IndexedDB). Names without
// the format are of older editors; what waits in one is sent and removed
// (rescueOlderGenerations). The offline queue finds both (components/offline-uploads.ts).
export const olderStoreName = (userId: string, pageId: string, rowId: string | undefined, generation: string) =>
  `flowplan:${userId}:${pageId}:${rowId || "page"}:${generation}`;
export const documentStoreName = (userId: string, pageId: string, rowId: string | undefined, generation: string) =>
  `${olderStoreName(userId, pageId, rowId, generation)}:${DOCUMENT_FORMAT}`;
// Every name a store of the document may have: this editor's first, then
// those of older ones.
export const documentStoreNames = (...document: Parameters<typeof olderStoreName>) => {
  const older = olderStoreName(...document);
  return [...Array.from({ length: DOCUMENT_FORMAT - 1 }, (_, i) => `${older}:${DOCUMENT_FORMAT - i}`), older];
};
export const storeKnowsFormat = (name: string) => knowsFormat(name.split(":")[5]);
