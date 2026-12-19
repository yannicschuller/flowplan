// What a linked database embedded in a document may change (issue #67).
//
// The records follow the rights on the data source, the view (filters,
// sorting, columns) the rights on the host page. A host page someone may
// edit but whose text is read-only right now – opened in reading mode – keeps
// its layout: the embed's views cannot be changed there (no filters, sorts,
// grouping, columns or view settings, no reordering). Its records stay
// editable for whoever may edit them (#1347): renaming, ticking off, editing
// fields, moving a card to another column, adding and deleting. Reading mode
// is a preference on this device, not a permission; the server is not asked.
export type EmbedRole = "owner" | "editor" | "viewer" | string;
export function linkedDatabaseAccess(input: {
  // The document around the embed is editable right now.
  editorEditable: boolean;
  role: EmbedRole;
  locked: boolean;
  hostRole: EmbedRole;
  hostLocked: boolean;
}) {
  const hostWritable = input.hostRole !== "viewer" && !input.hostLocked;
  const reading = hostWritable && !input.editorEditable;
  return {
    reading,
    editable: input.role !== "viewer" && !input.locked,
    viewEditable: hostWritable && !reading,
  };
}

// What reading mode refuses in a linked database (#1347): changes of its
// saved views – their filters, sorting, grouping, columns and settings
// (`database.update`) and a record's place in their order (`row.move`).
// Record changes go through; the server checks the rights as always.
const VIEW_ACTIONS = new Set(["database.update", "row.move"]);
export function readingAllows(action: unknown) {
  return !VIEW_ACTIONS.has(String(action));
}
