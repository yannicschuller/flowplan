// The properties and the record template set in quick capture (#1936, #1937).
// Apart from their interface (components/capture-properties.tsx), which loads
// only once the capture sheet is open.
export type CaptureField = {
  id: string;
  name: string;
  type: string;
  options?: string[];
  multiple?: boolean;
  noTime?: boolean;
  unit?: string;
  relation?: { title: string };
};
// The chosen template: undefined the database's default, null none.
export type CaptureTemplate = string | null | undefined;
// A number property holds the number; text there is what could not be read.
export type CapturePropertyValue = string | number | boolean | string[];
// `titles`: a relation's chosen records, by id.
export type CaptureProperty = { field: CaptureField; value: CapturePropertyValue; titles?: Record<string, string> };

// What goes with the save: values by property id, none for a line left empty.
export function capturePropertyFields(properties: CaptureProperty[]) {
  const out: Record<string, unknown> = {};
  for (const { field, value } of properties)
    if (value !== "" && !(Array.isArray(value) && !value.length)) out[field.id] = value;
  return out;
}
