// Flowlets (#1318): the next version of block extensions – bundles Flowplan
// hosts itself (modules/flowlets/flowlets.ts) instead of pages on another address. This
// module holds what the server and the browser share: the manifest of a
// bundle (flowplan-plugin.json with "manifestVersion": 2), its grants, the
// data sources a block declares and the bindings a block instance stores.
// No server imports. Design note: docs/specs/flowlets.md.
import { z } from "zod";
import { DEFAULT_FRAME_HEIGHT, MAX_FRAME_HEIGHT, MIN_FRAME_HEIGHT } from "@/modules/document-model/plugin-protocol";

export const FLOWLET_PROTOCOL = "flowplan-plugin/2";
export const FLOWLET_SDK_VERSION = "1";

// What a Flowlet may ask for. Records always with the reader's own rights;
// "delete" does not exist. "user.self" is optional: whoever approves may
// leave it out. Network origins only where the administrators allow them
// (modules/flowlets/flowlets.ts effectiveNetwork).
export const RECORD_GRANTS = ["records.read", "records.subscribe", "records.update", "records.create"] as const;
export const PLAIN_GRANTS = [...RECORD_GRANTS, "page.read", "user.self"] as const;
export type PlainGrant = (typeof PLAIN_GRANTS)[number];
export const OPTIONAL_GRANTS: readonly string[] = ["user.self"];
// "network:https://api.example.org" (an origin: scheme, host, port; HTTPS only).
export const NETWORK_GRANT = /^network:https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/;
export const isNetworkGrant = (grant: string) => NETWORK_GRANT.test(grant);
export const networkOrigin = (grant: string) => grant.slice("network:".length);
export const flowletGrant = z
  .string()
  .trim()
  .transform((value) => (value.startsWith("network:") ? value.toLowerCase() : value))
  .refine((value) => PLAIN_GRANTS.some((grant) => grant === value) || isNetworkGrant(value), "Unbekannte Berechtigung.");

// The value types a data source's property may have, and the property
// types of a database each one can be bound to.
export const PROPERTY_TYPES = ["text", "number", "checkbox", "select", "multiSelect", "date", "url", "person"] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];
export const COMPATIBLE_FIELDS = {
  text: ["text", "url", "email", "phone", "id"],
  number: ["number"],
  checkbox: ["checkbox"],
  select: ["select"],
  multiSelect: ["multiselect"],
  date: ["date"],
  url: ["url", "text"],
  person: ["person"],
} satisfies Record<PropertyType, readonly string[]>;
// Properties a Flowlet may write (the others are computed or system values).
export const WRITABLE_FIELDS = new Set(["text", "number", "checkbox", "select", "multiselect", "date", "url", "email", "phone", "person"]);

const key = z.string().regex(/^[a-zA-Z][\w-]{0,39}$/, "Schlüssel bestehen aus Buchstaben, Ziffern, _ und -.");
const name = z.string().trim().min(1).max(60);
export const dataSourceSchema = z.object({
  name,
  description: z.string().trim().max(200).optional(),
  properties: z
    .record(key, z.object({ name, type: z.enum(PROPERTY_TYPES), required: z.boolean().default(false) }))
    .refine((value) => Object.keys(value).length >= 1 && Object.keys(value).length <= 30, "1 bis 30 Eigenschaften."),
});
export type DataSource = z.infer<typeof dataSourceSchema>;

// A relative path inside the bundle (no scheme, no "..", no backslash).
export const BUNDLE_PATH = /^(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}(\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}){0,7}$/;
const bundlePath = z.string().trim().regex(BUNDLE_PATH, "Der Einstieg muss ein Pfad im Paket sein.");
const settingField = z.object({
  type: z.enum(["string", "number", "boolean"]),
  label: z.string().trim().min(1).max(80),
  default: z.union([z.string().max(500), z.number(), z.boolean()]).optional(),
});

export const flowletManifestSchema = z
  .object({
    manifestVersion: z.literal(2),
    name,
    version: z.string().trim().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}([-+][\w.-]{1,30})?$/, "Version im Format 1.2.3 angeben."),
    description: z.string().trim().max(300).optional(),
    entry: bundlePath.default("index.html"),
    blocks: z
      .array(
        z.object({
          type: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "Blocktypen bestehen aus Kleinbuchstaben, Ziffern und Bindestrichen."),
          label: name,
          icon: z.string().trim().max(8).optional(),
          description: z.string().trim().max(160).optional(),
          entry: bundlePath.optional(),
          // The data sources this block type uses (keys of dataSources).
          dataSources: z.array(key).max(5).optional(),
        }),
      )
      .min(1)
      .max(20)
      .refine((blocks) => new Set(blocks.map((b) => b.type)).size === blocks.length, "Blocktypen müssen eindeutig sein."),
    dataSources: z
      .record(key, dataSourceSchema)
      .refine((value) => Object.keys(value).length <= 5, "Höchstens 5 Datenquellen.")
      .default({}),
    grants: z.array(flowletGrant).max(20).default([]),
    size: z
      .object({
        height: z.number().int().min(MIN_FRAME_HEIGHT).max(MAX_FRAME_HEIGHT).default(DEFAULT_FRAME_HEIGHT),
        maxHeight: z.number().int().min(MIN_FRAME_HEIGHT).max(MAX_FRAME_HEIGHT).default(800),
      })
      .default({ height: DEFAULT_FRAME_HEIGHT, maxHeight: 800 }),
    settings: z
      .record(z.string().regex(/^[a-zA-Z][\w-]{0,39}$/), settingField)
      .refine((value) => Object.keys(value).length <= 20, "Höchstens 20 Einstellungen.")
      .default({}),
  })
  .superRefine((manifest, ctx) => {
    for (const block of manifest.blocks)
      for (const source of block.dataSources || [])
        if (!manifest.dataSources[source]) ctx.addIssue({ code: "custom", path: ["blocks"], message: `Unbekannte Datenquelle: ${source}` });
    if (manifest.grants.some((g) => g.startsWith("records.")) && !Object.keys(manifest.dataSources).length)
      ctx.addIssue({ code: "custom", path: ["dataSources"], message: "Datensatz-Berechtigungen brauchen eine Datenquelle." });
  })
  .transform((manifest) => ({ ...manifest, grants: [...new Set(manifest.grants)].sort() }));
export type FlowletManifest = z.infer<typeof flowletManifestSchema>;
// The data sources a block type uses: its own list, else all of them.
export const blockSources = (manifest: FlowletManifest, blockType: string) =>
  manifest.blocks.find((b) => b.type === blockType)?.dataSources ?? Object.keys(manifest.dataSources);

// ---- Grants and approvals ----

// Grants a new version asks for that an approval does not cover. Empty:
// the approval carries over (a narrower or equal set never asks again).
export function widerGrants(requested: readonly string[], approved: readonly string[]) {
  return requested.filter((g) => !approved.includes(g) && !OPTIONAL_GRANTS.includes(g));
}
// What an approval grants: the requested grants, an optional one only
// when chosen.
export function approvedGrants(requested: readonly string[], optionalChosen: readonly string[]) {
  return requested.filter((g) => !OPTIONAL_GRANTS.includes(g) || optionalChosen.includes(g)).sort();
}
// The network origins a Flowlet may reach: what it asks for and was
// approved, and only where the administrators allow it.
export function intersectNetwork(grants: readonly string[], allowed: readonly string[], networkOn: boolean) {
  if (!networkOn) return [];
  const set = new Set(allowed.map((o) => o.toLowerCase()));
  return grants.filter(isNetworkGrant).map(networkOrigin).filter((o) => set.has(o)).sort();
}

// ---- Bindings (stored in the block, modules/document-model/plugin-node.ts) ----

// Per data source: the database (optionally one of its views) and, per
// declared property, the database's property it reads and writes.
export const bindingSchema = z.object({
  database: z.uuid(),
  view: z.string().max(100).optional(),
  properties: z.record(key, z.string().min(1).max(100)),
});
export type Binding = z.infer<typeof bindingSchema>;
export const bindingsSchema = z.record(key, bindingSchema).refine((value) => Object.keys(value).length <= 5);
export type Bindings = z.infer<typeof bindingsSchema>;
export const MAX_BINDINGS_TEXT = 8 * 1024;
const bindingText = z.string().min(1).max(MAX_BINDINGS_TEXT);
export function decodeBindings(raw: Parameters<typeof bindingText.safeParse>[0]): Bindings {
  const text = bindingText.safeParse(raw);
  if (!text.success) return {};
  try {
    const parsed = bindingsSchema.safeParse(JSON.parse(text.data));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}
export const storedBindings = (text: Parameters<typeof decodeBindings>[0]) => {
  const bindings = decodeBindings(text);
  return Object.keys(bindings).length ? JSON.stringify(bindings) : "";
};

// ---- Record queries ----

export const MAX_PAGE_ROWS = 100;
export const DEFAULT_PAGE_ROWS = 50;
// A query pages through at most this many matches.
export const MAX_QUERY_OFFSET = 10_000;
export const QUERY_OPS = ["eq", "neq", "contains", "not_contains", "gt", "gte", "lt", "lte", "empty", "notempty", "checked", "unchecked", "any_of", "none_of", "before", "after"] as const;
const scalar = z.union([z.string().max(500), z.number().finite(), z.boolean(), z.null()]);
export const recordQuerySchema = z.object({
  filter: z
    .object({
      join: z.enum(["and", "or"]).default("and"),
      rules: z
        .array(z.object({ property: key, op: z.enum(QUERY_OPS), value: scalar.optional(), values: z.array(z.string().max(500)).max(50).optional() }))
        .max(20),
    })
    .optional(),
  sort: z.array(z.object({ property: key, direction: z.enum(["asc", "desc"]).default("asc") })).max(3).optional(),
  limit: z.number().int().min(1).max(MAX_PAGE_ROWS).optional(),
  cursor: z.string().regex(/^\d{1,5}$/).optional(),
});
export type RecordQuery = z.infer<typeof recordQuerySchema>;
export const recordValuesSchema = z.record(key, z.union([scalar, z.array(z.string().max(500)).max(100), z.object({ start: z.string().max(40), end: z.string().max(40).optional() })]));
