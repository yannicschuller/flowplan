import { isCellText } from "./empty-value";
import { recordPropertiesPlaces, type RecordOpenMode, recordSubPagesPlaces, recordLayoutSchema, type RecordLayout } from "@/modules/shared/record-layout-schema";
export { recordOpenModes, type RecordOpenMode, recordSubPagesPlaces, recordLayoutSchema, type RecordLayout } from "@/modules/shared/record-layout-schema";
import { cleanRecordSections } from "./record-sections";

export const recordOpenLabels = {
  center: "Mittig",
  side: "Seitenleiste",
  full: "Ganze Seite",
} satisfies Record<RecordOpenMode, string>;
// Where the properties sit (#1070): "top" above the record's text (the
// default, as before), "side" in a column right of it – sticky, on its own
// scroll, collapsible per device (modules/databases/record-side-column.ts). Only where the
// record has room: see propertiesBeside() and RECORD_SIDE_MIN_WIDTH.
export { recordPropertiesPlaces } from "@/modules/shared/record-layout-schema";
export type RecordPropertiesPlace = (typeof recordPropertiesPlaces)[number];
// The record's own width (its content, measured in
// modules/screens/ui/database-view.tsx) from which the column stands beside the
// text: the column (RECORD_SIDE_COLUMN px) and its gap leave the text about
// 640 px. Narrower records show the properties above the text.
export const RECORD_SIDE_COLUMN = 300;
export const RECORD_SIDE_MIN_WIDTH = 960;
export const recordTooNarrowForSide = (width: number) => !(width >= RECORD_SIDE_MIN_WIDTH);
// Whether a record opened this way may show its properties beside the
// text at all: never on phones, in the side panel (docked or as the
// "Seitenleiste" dialog) or where the layout says "top". Printing keeps
// them above as well (app/globals.css).
export function propertiesBeside(
  place: RecordPropertiesPlace | undefined,
  where: { phone?: boolean; panel?: boolean },
): boolean {
  return place === "side" && !where.phone && !where.panel;
}
export type RecordSubPagesPlace = (typeof recordSubPagesPlaces)[number];
export const defaultRecordLayout: RecordLayout = recordLayoutSchema.parse({});
export function parseRecordLayout(raw: Parameters<typeof recordLayoutSchema.parse>[0]): RecordLayout {
  try {
    const value = isCellText(raw) ? JSON.parse(raw || "{}") : raw;
    return recordLayoutSchema.parse(value ?? {});
  } catch {
    return defaultRecordLayout;
  }
}
// A layout as the server stores it for these fields: the title stays
// visible, unknown properties are dropped from the hidden ones, the
// order (#305) keeps known properties, each once, and so do the sections
// (#646), each property in one section at most.
export function cleanRecordLayout(layout: RecordLayout, fields: readonly { id: string }[]): RecordLayout {
  const next: RecordLayout = {
    ...layout,
    hidden: [...new Set(layout.hidden)].filter((fid) => fid !== fields[0]?.id && fields.some((f) => f.id === fid)),
  };
  const order = cleanRecordOrder(layout.order, fields);
  if (order) next.order = order;
  else delete next.order;
  const sections = cleanRecordSections(layout.sections, fields);
  if (sections) next.sections = sections;
  else delete next.sections;
  return next;
}
// The fields in the record page's order: the title first, then the listed
// properties, then the rest in the database's order.
export function orderRecordFields<F extends { id: string }>(fields: F[], order: readonly string[] | undefined): F[] {
  if (!order?.length || fields.length < 2) return fields;
  const [title, ...rest] = fields;
  const rank = new Map<string, number>();
  for (const id of order) if (!rank.has(id)) rank.set(id, rank.size);
  const listed = rest.filter((f) => rank.has(f.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return [title, ...listed, ...rest.filter((f) => !rank.has(f.id))];
}
// A stored order as the server keeps it: known properties only (not the
// title), each once; none when it says nothing.
export function cleanRecordOrder(order: readonly string[] | undefined, fields: readonly { id: string }[]) {
  const known = new Set(fields.slice(1).map((f) => f.id));
  const ids = [...new Set(order || [])].filter((id) => known.has(id));
  return ids.length ? ids : undefined;
}
// A property moved before or after another one; the new order of all
// properties (without the title). null when nothing changes.
export function moveRecordField(
  fields: readonly { id: string }[],
  order: readonly string[] | undefined,
  fieldId: string,
  targetId: string,
  place: "before" | "after",
): string[] | null {
  if (fieldId === targetId) return null;
  const current = orderRecordFields([...fields], order).slice(1).map((f) => f.id);
  if (!current.includes(fieldId)) return null;
  const ids = current.filter((id) => id !== fieldId);
  const at = ids.indexOf(targetId);
  if (at < 0) return null;
  ids.splice(place === "after" ? at + 1 : at, 0, fieldId);
  return ids.join("\n") === current.join("\n") ? null : ids;
}
export { isEmptyValue as emptyCell } from "./empty-value";
