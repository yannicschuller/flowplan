// The block options of a linked database (#852), stored on the block
// (modules/document-model/document-schema.ts LinkedDatabase):
// - compact: no header ("Verknüpfte Datenbank · Quelle ↗ · Entfernen") and
//   no toolbar of the view (tabs, filter, sort, group, properties, search,
//   AI, export, "Neu", ⋯) – for everyone reading the page; editors keep a
//   small handle on hover or focus for the options.
// - fullWidth: the block spans the main area like a page at "Volle Breite",
//   also on a page of normal width (not on phones).
// - borderless (#1347): only the block's frame goes ("Ohne Rahmen"); the
//   header, the view tabs and the toolbar stay. Compact has no frame anyway.
import type { Attrs } from "@tiptap/pm/model";

export type LinkedBlockOptions = { compact: boolean; fullWidth: boolean; borderless: boolean };

type LinkedBlockAttrs = Attrs & { compact?: unknown; fullWidth?: unknown; borderless?: unknown };
export function linkedBlockOptions(attrs: LinkedBlockAttrs | null | undefined): LinkedBlockOptions {
  return { compact: attrs?.compact === true, fullWidth: attrs?.fullWidth === true, borderless: attrs?.borderless === true };
}

// The block menu's "Suchen" for a compact block: sent to the block's element,
// its view opens the search field.
export const LINKED_SEARCH_EVENT = "flowplan:linked-database-search";
