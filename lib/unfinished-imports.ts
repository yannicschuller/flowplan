// Imports this tab has begun and not brought to an end (#2081): the parts that
// are in, with their answers, and the keys of those whose answer got lost. The
// same file imported once more goes on with the rest (importRun in
// lib/upload-retry.ts). A complete import is forgotten: the same file after it
// adds its records again. `scope` names where an import goes, and for a file
// that is sent in several parts also its content.
export type ImportPart = { key: string; answer?: { value: unknown } };
// `prepared`: what the file became on the first try. Its records and
// properties may be there by now, so read once more it would be another one.
export type UnfinishedImport = { parts: Map<string, ImportPart>; prepared?: unknown };

const unfinished = new Map<string, UnfinishedImport>();
export function unfinishedImport(scope: string): UnfinishedImport {
  let known = unfinished.get(scope);
  if (!known) unfinished.set(scope, (known = { parts: new Map() }));
  return known;
}
export const forgetImport = (scope: string) => void unfinished.delete(scope);
// Records into a database (from a file, as cards or contacts). Taken away
// again there (components/workspace-app.tsx), they are missing: the next
// import of the file adds them anew.
export const rowsImport = (pageId: string, content: string) => `rows.import:${pageId}:${content}`;
export function forgetImportsInto(pageId: string) {
  for (const scope of unfinished.keys()) if (scope.includes(pageId)) unfinished.delete(scope);
}

// A short name for a long content, for telling two of them apart (cyrb53, as
// in lib/shared-text.ts).
export function fingerprint(text: string) {
  let a = 0xdeadbeef,
    b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}-${4294967296 * (2097151 & b) + (a >>> 0)}`;
}
