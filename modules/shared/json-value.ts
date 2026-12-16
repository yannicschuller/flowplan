import { z } from "zod";
import { anyNumber } from "@/modules/shared/stored-object";

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue | undefined };
const jsonTree: z.ZodType<JsonValue> = z.lazy(() => z.union([z.string(), anyNumber, z.boolean(), z.null(), z.array(jsonTree), z.record(z.string(), jsonTree.optional())]));
export const parsedJson = z.custom<JsonValue>((value) => jsonTree.safeParse(value).success);

export type JsonMembers = { [key: string]: JsonValue | undefined };
// The members of a received JSON value as `value?.key` reads them: a value that is not an object has none.
export const jsonMembers = (value: JsonValue | undefined): JsonMembers => (z.util.isObject(value) ? value : {});
// The members of a value that must be there: null and undefined fail, as `value.key` does.
export function requiredMembers(value: JsonValue | undefined): JsonMembers {
  if (value === null || value === undefined) throw new TypeError(`Cannot read properties of ${String(value)}`);
  return jsonMembers(value);
}
// A list that may be left out (`value || []`): a falsy value is none, any other value that is not a list fails, as a list method called on it does.
export function optionalList(value: JsonValue | undefined): JsonValue[] {
  if (Array.isArray(value)) return value;
  if (value) throw new TypeError(`${String(value)} is not a list`);
  return [];
}
// The items `for (… of value || [])` and `...(value || [])` go through: a list's items, a text's characters; another value fails as not iterable.
export function iteratedItems(value: JsonValue | undefined): JsonValue[] {
  const text = z.string().safeParse(value);
  return text.success ? [...text.data] : optionalList(value);
}
