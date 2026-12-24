// Finding the records of a relation by typing, and creating the typed one
// when no record is called that yet (#1517, modules/databases/ui/cell-input.tsx
// RelationPicker), within the picker's filter (#1694). Client-safe (no
// server imports).

// Longer texts are no title (as the search for similar titles, app/api/related).
export const MAX_NEW_RELATION_TITLE = 300;

// Case and the spaces around do not count (a phone's keyboard adds one
// after a word); accents do: "Rene" and "René" are two names.
const fold = (text: string) => text.normalize("NFC").trim().toLocaleLowerCase("de");

type RelationSearch<R> = {
  // The records whose title contains the text, in the database's order.
  matches: R[];
  // Kept records whose title contains the text and that the filter hides.
  outside: R[];
  // The title a new record would get: typed, and no record's title yet –
  // judged by every record, whatever the filter shows.
  create?: string;
  // The record called exactly that when only the filter hides it: there is
  // no offer to create it again, and the picker says why.
  hidden?: R;
};
export function searchRelation<R extends { id: string }>(
  rows: readonly R[],
  query: string,
  titleOf: (row: R) => string,
  // The picker's filter: the records that match it, and those shown all the
  // same – linked ones, so they can still be unlinked.
  filter?: { within: ReadonlySet<string>; keep: ReadonlySet<string> } | null,
): RelationSearch<R> {
  const q = fold(query);
  const matches: R[] = [],
    outside: R[] = [];
  let exact = false,
    hidden: R | undefined;
  for (const row of rows) {
    const title = fold(titleOf(row));
    if (!title.includes(q)) continue;
    const shown = !filter || filter.within.has(row.id) ? matches : filter.keep.has(row.id) ? outside : null;
    shown?.push(row);
    if (!q || title !== q) continue;
    if (shown) exact = true;
    else hidden ??= row;
  }
  const title = query.trim();
  return {
    matches,
    outside,
    create: q && !exact && !hidden && title.length <= MAX_NEW_RELATION_TITLE ? title : undefined,
    hidden: exact ? undefined : hidden,
  };
}
