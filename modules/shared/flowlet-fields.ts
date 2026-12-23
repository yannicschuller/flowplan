// Which database properties fit a Flowlet's data source (#1318). Apart from
// modules/shared/flowlet-manifest.ts and its schemas: the database view loads this, the
// rest only comes with a Flowlet itself.
import type { DataSource } from "./flowlet-manifest";

// The value types a data source's property may have, and the property
// types of a database each one can be bound to.
export const PROPERTY_TYPES = ["text", "number", "checkbox", "select", "multiSelect", "date", "url", "person"] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];
export const COMPATIBLE_FIELDS: Record<PropertyType, readonly string[]> = {
  text: ["text", "url", "email", "phone", "id"],
  number: ["number"],
  checkbox: ["checkbox"],
  select: ["select"],
  multiSelect: ["multiselect"],
  date: ["date"],
  url: ["url", "text"],
  person: ["person"],
};
// A property of the same name is the first guess.
export function guessProperties(source: DataSource, fields: { id: string; name: string; type: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [prop, spec] of Object.entries(source.properties)) {
    const field = fields.find((f) => COMPATIBLE_FIELDS[spec.type].includes(f.type) && f.name.trim().toLowerCase() === spec.name.trim().toLowerCase());
    if (field) out[prop] = field.id;
  }
  return out;
}
