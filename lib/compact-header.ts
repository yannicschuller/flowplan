// "Kompakter Kopf" / "Compact header" (#1078): a database opened as a page
// (main frame and split view, components/workspace-app.tsx and
// components/split-pane.tsx) shows its title small on one line, in the row
// of the view tabs, with the toolbar beside them where there is room; the
// cover, the icon and the tags and properties are hidden (kept, and shown
// again when the switch is off). More room for the records.
//
// Stored with the database, so everyone sees the same: the database
// settings' `compactHeader` (lib/database-settings-schema.ts), changed with
// "database.settings" – off removes the key. Published pages follow it
// (components/public-page.tsx); inline databases in documents never use it.
import type { DatabaseSettings } from "./database-settings-schema";
import type { Page } from "./types";

// Whether the page shows the compact header.
export function compactHeaderOn(page: Pick<Page, "kind">, settings: Pick<DatabaseSettings, "compactHeader"> | null | undefined): boolean {
  return page.kind === "database" && settings?.compactHeader === true;
}

// The command that switches it: on stores true, off removes the setting.
export function compactHeaderCommand(pageId: string, on: boolean) {
  return { action: "database.settings", pageId, settings: { compactHeader: on ? true : null } };
}

// The class on the page's <article> (app/globals.css): less room above.
export const COMPACT_HEADER_CLASS = "compact-header";
