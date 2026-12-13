// The column of properties beside a record's text (#1070, "Eigenschaften
// rechts neben dem Text" in the database's record layout) folds to a narrow
// strip, so the text gets the room. Remembered on this device, per database,
// like the side panel's width (modules/ui/side-panel.ts): one list of the
// databases whose column is folded, the latest last, at most
// MAX_FOLDED_SIDE_COLUMNS. Free of React and the DOM.

import { isCellText } from "@/modules/database-model/empty-value";

export const SIDE_COLUMN_KEY = "flowplan-record-side-folded";
export const MAX_FOLDED_SIDE_COLUMNS = 200;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const storage = (): Store | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

// The databases whose column is folded (anything unreadable: none).
export function readFoldedSideColumns(store: Store | null = storage()): string[] {
  try {
    const list = JSON.parse(store?.getItem(SIDE_COLUMN_KEY) || "[]");
    return Array.isArray(list)
      ? [...new Set(list.filter((id): id is string => isCellText(id) && id.length > 0 && id.length <= 100))].slice(-MAX_FOLDED_SIDE_COLUMNS)
      : [];
  } catch {
    return [];
  }
}
export const sideColumnFolded = (databaseId: string, store: Store | null = storage()) => readFoldedSideColumns(store).includes(databaseId);
// Keeps the choice for one database; an open column is the default, so
// opening it again only drops the entry.
export function writeSideColumnFolded(databaseId: string, folded: boolean, store: Store | null = storage()) {
  const rest = readFoldedSideColumns(store).filter((id) => id !== databaseId);
  const next = folded ? [...rest, databaseId].slice(-MAX_FOLDED_SIDE_COLUMNS) : rest;
  try {
    if (next.length) store?.setItem(SIDE_COLUMN_KEY, JSON.stringify(next));
    else store?.removeItem(SIDE_COLUMN_KEY);
  } catch {}
}
