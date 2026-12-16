import { z } from "zod";

// "Verwandte Seiten" and "Verlinkt von" below a page (#1201) fold like
// "Nicht verlinkte Erwähnungen": a chevron and the count in the heading.
// Open by default; the person's choice is one per panel for all pages, kept
// in the account (users.discovery_folds, JSON, NULL: never chosen) and
// therefore the same on every device. The related pages below a record
// fold per database instead (modules/document-model/page-view-prefs.ts, database.collapseRelated).
//
// Plain data and pure functions: the browser (modules/document-model/discovery-folds-client.ts)
// and the server (modules/document-model/discovery-folds-server.ts) read it alike.
export const DISCOVERY_FOLDS = ["related", "backlinks"] as const;
export type DiscoveryFold = (typeof DISCOVERY_FOLDS)[number];
// true: folded.
export type DiscoveryFolds = Record<DiscoveryFold, boolean>;
export const NOTHING_FOLDED: DiscoveryFolds = { related: false, backlinks: false };

export const discoveryFoldSchema = z.enum(DISCOVERY_FOLDS);
export const discoveryFoldsSchema = z.object({ related: z.boolean(), backlinks: z.boolean() }).strict();

// A stored value read leniently: a JSON string or an object; only real
// booleans count, anything else (NULL, broken JSON, unknown keys) is open.
export function discoveryFoldsOf(value: unknown): DiscoveryFolds {
  let data = value;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return { ...NOTHING_FOLDED };
    }
  }
  const out = { ...NOTHING_FOLDED };
  if (!data || typeof data !== "object" || Array.isArray(data)) return out;
  for (const fold of DISCOVERY_FOLDS) if ((data as Record<string, unknown>)[fold] === true) out[fold] = true;
  return out;
}

export const sameFolds = (a: DiscoveryFolds, b: DiscoveryFolds) => DISCOVERY_FOLDS.every((f) => a[f] === b[f]);
