// A Flowlet outside a document (#1318, docs/specs/flowlets.md "Surfaces"):
// what a dashboard tile, a database view of the type "flowlet" and a
// whiteboard element store of it – which block of which Flowlet, its data
// sources and its state. Client-safe (zod only).
//
// Who saves the dashboard's tiles or a database's views as a whole never
// writes the state and the bindings of a block that is there already
// (keepStored): they have commands of their own (dashboard.flowlet,
// database.flowlet), so an open editor with an older copy cannot undo them.
import { z } from "zod";
import { COMPATIBLE_FIELDS, MAX_BINDINGS_TEXT, MAX_SURFACE_DATA, decodeBindings, storedBindings, type Bindings, type DataSource } from "./flowlet-manifest";
import { byteLength } from "./plugin-protocol";

const stateText = z
  .string()
  .max(MAX_SURFACE_DATA)
  .refine((text) => {
    try {
      JSON.parse(text);
      return byteLength(text) <= MAX_SURFACE_DATA;
    } catch {
      return false;
    }
  }, "Der Zustand des Flowlets ist zu groß oder ungültig.");
const bindingsText = z.string().max(MAX_BINDINGS_TEXT).transform(storedBindings);
export const flowletPlacement = {
  pluginId: z.uuid(),
  blockType: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/i),
  // Shown in place of the frame wherever there is none.
  label: z.string().max(60).default(""),
  bindings: bindingsText.default(""),
  data: stateText.default("null"),
};
export const flowletPlacementSchema = z.object(flowletPlacement);
export type FlowletPlacement = z.infer<typeof flowletPlacementSchema>;
// dashboard.flowlet, database.flowlet: the state, the bindings or both.
export const flowletPatchSchema = z
  .object({ data: stateText.optional(), bindings: bindingsText.optional() })
  .refine((patch) => patch.data !== undefined || patch.bindings !== undefined, "Nichts zu speichern.");

const samePlace = (a: FlowletPlacement | undefined, b: FlowletPlacement) => !!a && a.pluginId === b.pluginId && a.blockType === b.blockType;
export function keepStored<T extends FlowletPlacement>(next: T, stored: FlowletPlacement | undefined): T {
  return samePlace(stored, next) ? { ...next, bindings: stored!.bindings, data: stored!.data } : next;
}
// Bindings of a copied page follow the databases copied along; every other
// one is cleared (as in documents, lib/flowlet-copy.ts).
export function movedBindings(text: string, pageIds: ReadonlyMap<string, string>): string {
  const bindings = Object.fromEntries(Object.entries(decodeBindings(text)).flatMap(([source, binding]) => (pageIds.has(binding.database) ? [[source, { ...binding, database: pageIds.get(binding.database)! }]] : [])));
  return Object.keys(bindings).length ? JSON.stringify(bindings) : "";
}
// The same for the views of a copied database.
export const movedViews = <V extends { flowlet?: FlowletPlacement }>(views: V[], pageIds: ReadonlyMap<string, string>): V[] =>
  views.map((v) => (v.flowlet ? { ...v, flowlet: { ...v.flowlet, bindings: movedBindings(v.flowlet.bindings, pageIds) } } : v));
// The database view "Flowlet": its first data source is this view, whatever
// is stored; the properties mapped in it stay (an imported copy has other
// page ids and the same property ids; the server skips missing ones).
export function viewBindings(text: string, source: string | undefined, database: string, view: string): string {
  const bindings: Bindings = decodeBindings(text);
  if (!source) return storedBindings(text);
  bindings[source] = { database, view, properties: bindings[source]?.properties ?? {} };
  return JSON.stringify(bindings);
}

// A property of the same name is the first guess.
export function guessProperties(source: DataSource, fields: { id: string; name: string; type: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [prop, spec] of Object.entries(source.properties)) {
    const field = fields.find((f) => COMPATIBLE_FIELDS[spec.type].includes(f.type) && f.name.trim().toLowerCase() === spec.name.trim().toLowerCase());
    if (field) out[prop] = field.id;
  }
  return out;
}

/* ---- Whiteboard elements ---- */

// An element of the type "embed" with these three keys of its own: a client
// that does not know them (an older app, a display) draws the neutral
// placeholder of an unknown embed and keeps them. The state and the bindings
// are keys apart, so a changed state writes nothing else.
export type BoardFlowlet = { pluginId: string; blockType: string; label: string };
const boardFlowletSchema = z.object({ pluginId: flowletPlacement.pluginId, blockType: flowletPlacement.blockType, label: z.string().max(60).catch("") });
type BoardItem = { type?: unknown; flowlet?: unknown; flowletBindings?: unknown; flowletData?: unknown };
export function boardFlowlet(item: BoardItem | null | undefined): BoardFlowlet | null {
  if (item?.type !== "embed" || !item.flowlet) return null;
  const parsed = boardFlowletSchema.safeParse(item.flowlet);
  return parsed.success ? parsed.data : null;
}
// Whether the element is a Flowlet at all, also one shown without its ids
// (a share link's visitors get only the label, lib/share-canvas.ts).
export const isBoardFlowlet = (item: BoardItem | null | undefined) => item?.type === "embed" && !!item.flowlet && typeof item.flowlet === "object";
export const boardFlowletLabel = (item: BoardItem) => {
  const label = (item.flowlet as { label?: unknown } | undefined)?.label;
  return (typeof label === "string" ? label.trim().slice(0, 60) : "") || "Flowlet";
};
export const boardFlowletData = (item: BoardItem) => (stateText.safeParse(item.flowletData).success ? (item.flowletData as string) : "null");
export const boardFlowletBindings = (item: BoardItem) => storedBindings(item.flowletBindings);
