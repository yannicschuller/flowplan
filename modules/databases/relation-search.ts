// Finding the records of a relation by typing, and creating the typed one
// when no record is called that yet (#1517, modules/databases/ui/cell-input.tsx
// RelationPicker). Client-safe (no server imports).

// Longer texts are no title (as the search for similar titles, app/api/related).
export const MAX_NEW_RELATION_TITLE = 300;

// Case and the spaces around do not count (a phone's keyboard adds one
// after a word); accents do: "Rene" and "René" are two names.
const fold = (text: string) => text.normalize("NFC").trim().toLocaleLowerCase("de");

type RelationSearch<R> = {
  // The records whose title contains the text, in the database's order.
  matches: R[];
  // The title a new record would get: typed, and no record's title yet.
  create?: string;
};
export function searchRelation<R extends { id: string }>(
  rows: readonly R[],
  query: string,
  titleOf: (row: R) => string,
): RelationSearch<R> {
  const q = fold(query);
  let exact = false;
  const matches = rows.filter((row) => {
    const title = fold(titleOf(row));
    if (q && title === q) exact = true;
    return title.includes(q);
  });
  const title = query.trim();
  return { matches, create: q && !exact && title.length <= MAX_NEW_RELATION_TITLE ? title : undefined };
}
