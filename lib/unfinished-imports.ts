// Imports this tab has begun and not brought to an end (#2081): the parts that
// are in, with their answers, and the keys of those whose answer got lost. The
// same file imported once more goes on with the rest (importRun in
// lib/upload-retry.ts), or starts anew if the person wants that
// (components/import-again.ts). A complete import is forgotten: the same file
// after it adds its records again. `scope` names where an import goes, and for
// a file that is sent in several parts also its content.
export type ImportPart = { key: string; answer?: { value: unknown } };
// `prepared`: what the file became on the first try. Its records and
// properties may be there by now, so read once more it would be another one.
// `deleted`: records were deleted there since.
export type UnfinishedImport = { parts: Map<string, ImportPart>; prepared?: unknown; deleted?: boolean };

const unfinished = new Map<string, UnfinishedImport>();
export function unfinishedImport(scope: string): UnfinishedImport {
  let known = unfinished.get(scope);
  if (!known) unfinished.set(scope, (known = { parts: new Map() }));
  return known;
}
export const forgetImport = (scope: string) => void unfinished.delete(scope);
// Records into a database (from a file, as cards or contacts).
export const rowsImport = (pageId: string, content: string) => `rows.import:${pageId}:${content}`;
// Every command this tab sends (components/ui.tsx api()) that may take records
// away. Whether an import had brought them is not known, so nothing is
// forgotten, only marked.
type Sent = { action?: unknown; operation?: unknown; pageId?: unknown; mutation?: Sent; op?: { kind?: unknown }; items?: { kind?: unknown; pageId?: unknown }[] };
export function recordsDeleted({ action, operation, pageId, mutation, op, items }: Sent): void {
  // In an embedded database, and a selection in My tasks.
  if (action === "linked.command" && mutation) return recordsDeleted(mutation);
  if (action === "tasks.batch" && op?.kind === "delete")
    return items?.forEach((item) => item.kind === "record" && recordsDeleted({ action: "row.delete", pageId: item.pageId }));
  if (action !== "row.delete" && action !== "snapshot.restore" && !(action === "rows.bulk" && operation === "delete")) return;
  for (const [scope, known] of unfinished) if (scope.includes(String(pageId))) known.deleted = true;
}
// Whether an import that is started again needs the person's word on how it
// goes on: a part of it is in, or one without an answer may have come in and
// been deleted since.
export function importBegun(scope: string) {
  const known = unfinished.get(scope);
  return !!known?.parts.size && (!!known.deleted || [...known.parts.values()].some((part) => part.answer));
}

// Whether a page, which an import had made, is known to be deleted (`gone` in
// lib/upload-retry.ts).
export const deletedAmong = (pages: readonly { id: string; deleted_at?: string | null }[]) => (pageId: unknown) => pages.some((page) => page.id === pageId && !!page.deleted_at);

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
