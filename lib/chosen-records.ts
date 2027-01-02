// What a record menu or a selection bar acts on: exactly the records it
// counts, as id and version – also those of a large database that "select
// all" chose without loading them (lib/row-window.ts). A loaded record has
// the version on screen; of the others only the one of the selection is known.
export function chosenRecords(
  ids: readonly string[],
  loaded: readonly { id: string; version: number }[],
  // The selection with its versions; null where every record is loaded: what
  // is not among them is gone.
  selection: ReadonlyMap<string, number> | null,
): { id: string; version: number }[] {
  const versions = new Map(loaded.map((r) => [r.id, r.version]));
  return [...new Set(ids)].flatMap((id) => {
    const version = versions.get(id) ?? selection?.get(id);
    return version === undefined ? [] : [{ id, version }];
  });
}
