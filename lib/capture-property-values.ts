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
export type CapturePropertyValue = string | boolean | string[];
// `titles`: a relation's chosen records, by id.
export type CaptureProperty = { field: CaptureField; value: CapturePropertyValue; titles?: Record<string, string> };

// What goes with the save: values by property id, none for a line left empty.
export function capturePropertyFields(properties: CaptureProperty[]) {
  const out: Record<string, unknown> = {};
  for (const { field, value } of properties) {
    if (value === "" || (Array.isArray(value) && !value.length)) continue;
    if (field.type === "number") {
      const number = Number(String(value).replace(",", "."));
      if (Number.isFinite(number)) out[field.id] = number;
    } else out[field.id] = value;
  }
  return out;
}
