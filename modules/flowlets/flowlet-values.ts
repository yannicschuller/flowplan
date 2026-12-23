// Values a Flowlet or a caller hands over, against what the manifest
// declares (#1318): an action's inputs, an event's values. Shared by the
// server (modules/flowlets/flowlet-actions.ts) and the command line tool's stand-in for
// Flowplan (sdk/flowlet-cli/build/host.ts). No server imports.
import { anyNumber } from "@/modules/shared/stored-object";
import { recordValuesSchema, type FlowletAction, type PropertyType } from "@/modules/shared/flowlet-manifest";
import { z } from "zod";

export type FlowletValue = z.infer<typeof recordValuesSchema>[string];
// What somebody handed over, not checked yet.
type Given = Parameters<typeof recordValuesSchema.valueType.safeParse>[0];
export type ValueSpec = FlowletAction["inputs"][string];
// An own entry only: "constructor" is no action, event or value.
export const own = <T>(record: Record<string, T>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);
export const noValue = <T>(v: T) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);

const isText = <T>(value: T): value is T & string => z.util.getParsedType(value) === "string";
const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
export function fitsType(type: PropertyType, value: Given): boolean {
  switch (type) {
    case "number":
      return anyNumber.safeParse(value).success;
    case "checkbox":
      return value === true || value === false;
    case "multiSelect":
    case "person":
      return isText(value) || Array.isArray(value);
    case "date":
      return isText(value) && DATE.test(value) && Number.isFinite(Date.parse(value));
    default:
      return isText(value);
  }
}
// What is wrong with values for `specs` (null: nothing): known names only,
// the declared types, required ones there.
export function valuesProblem(specs: Record<string, ValueSpec>, values: { readonly [key: string]: Given }): string | null {
  for (const [key, value] of Object.entries(values)) {
    const spec = own(specs, key);
    if (!spec) return `Unbekannter Wert: ${key}`;
    if (!noValue(value) && !fitsType(spec.type, value)) return `${spec.name}: Wert passt nicht zum Typ ${spec.type}.`;
  }
  for (const [key, spec] of Object.entries(specs)) if (spec.required && noValue(own(values, key))) return `Es fehlt ein Wert: ${spec.name}`;
  return null;
}
// The record values an action writes for these inputs; an optional input
// left out leaves its property as it is.
export function actionValues(action: FlowletAction, inputs: Record<string, FlowletValue>) {
  const values: Record<string, FlowletValue> = {};
  for (const [property, from] of Object.entries(action.values)) {
    const value = "input" in from ? own(inputs, from.input) : from.value;
    if (value !== undefined) values[property] = value;
  }
  return values;
}
