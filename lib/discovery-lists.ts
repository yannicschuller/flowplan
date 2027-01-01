import { z } from "zod";

// How "Verlinkt von" (with the records' "Verknüpft von"), "Nicht verlinkte
// Erwähnungen" and "Verwandte Seiten" list their entries (#2011): the
// person's own choices for all three lists, the same on every device, kept
// beside the switches of the panels in users.discovery_panels
// ({ related, backlinks, mentions, lists: { … } }; `lists` missing: the
// defaults, which show everything in one list as before).
//
// - skipLinked: entries the page or record already names in one of its own
//   relation properties are left out;
// - spaces: spaces whose pages and records do not appear;
// - group: one list, or groups by space or by database;
// - mentions: unlinked mentions as cards with their sentence, or as links;
// - records: the lists of a record below its properties or below its content.
//
// The first two are applied on the server (lib/discovery-lists-server.ts),
// so the counts are right; the rest is the browser's.
// Plain data and pure functions for both.
export const DISCOVERY_GROUPS = ["none", "space", "database"] as const;
export type DiscoveryGroup = (typeof DISCOVERY_GROUPS)[number];
export const MENTION_LOOKS = ["card", "link"] as const;
export const RECORD_LISTS_PLACES = ["properties", "bottom"] as const;
export const MAX_LEFT_OUT_SPACES = 500;

export const discoveryListsSchema = z
  .object({
    skipLinked: z.boolean(),
    group: z.enum(DISCOVERY_GROUPS),
    spaces: z.array(z.uuid()).max(MAX_LEFT_OUT_SPACES),
    mentions: z.enum(MENTION_LOOKS),
    records: z.enum(RECORD_LISTS_PLACES),
  })
  .strict();
export type DiscoveryLists = z.infer<typeof discoveryListsSchema>;
export const DEFAULT_DISCOVERY_LISTS: DiscoveryLists = { skipLinked: false, group: "none", spaces: [], mentions: "card", records: "properties" };

// Read leniently, each choice on its own: anything unknown is the default.
export function discoveryListsOf(value: unknown): DiscoveryLists {
  const out = { ...DEFAULT_DISCOVERY_LISTS, spaces: [] as string[] };
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  const v = value as Record<string, unknown>;
  const one = <T extends string>(values: readonly T[], choice: unknown, fallback: T) => (values.includes(choice as T) ? (choice as T) : fallback);
  out.skipLinked = v.skipLinked === true;
  out.group = one(DISCOVERY_GROUPS, v.group, "none");
  out.mentions = one(MENTION_LOOKS, v.mentions, "card");
  out.records = one(RECORD_LISTS_PLACES, v.records, "properties");
  if (Array.isArray(v.spaces)) out.spaces = [...new Set(v.spaces.filter((id): id is string => z.uuid().safeParse(id).success))].slice(0, MAX_LEFT_OUT_SPACES);
  return out;
}
export const sameDiscoveryLists = (a: DiscoveryLists, b: DiscoveryLists) => JSON.stringify(discoveryListsOf(a)) === JSON.stringify(discoveryListsOf(b));

// Where an entry comes from, for the groups. A page has no database.
export type DiscoverySource = { space?: { id: string; name: string }; database?: { id: string; name: string } };
// key "": entries outside every group (pages, grouped by database).
export type DiscoveryGroupOf<T> = { key: string; name: string; items: T[] };
// The entries in groups, by name, each in the order it had; the pages last
// when grouped by database.
export function groupDiscovery<T>(items: readonly T[], group: DiscoveryGroup, source: (item: T) => DiscoverySource): DiscoveryGroupOf<T>[] {
  if (group === "none") return [{ key: "", name: "", items: [...items] }];
  const groups = new Map<string, DiscoveryGroupOf<T>>();
  for (const item of items) {
    const of = source(item)[group];
    const key = of?.id ?? "";
    const found = groups.get(key) ?? { key, name: of?.name ?? "", items: [] };
    found.items.push(item);
    groups.set(key, found);
  }
  return [...groups.values()].sort((a, b) => Number(!a.key) - Number(!b.key) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) || a.key.localeCompare(b.key));
}
