import { z } from "zod";

const entry = z.object({ id: z.string() });
const namedEntry = entry.extend({ name: z.string() });

export function bootstrapId(value: z.JSONType | undefined) {
  const result = entry.safeParse(value);
  if (!result.success) throw new TypeError("Expected a bootstrap entry with a string id");
  return result.data.id;
}

function isNamedEntry(value: z.JSONType | undefined): value is z.infer<typeof namedEntry> {
  return namedEntry.safeParse(value).success;
}

export function namedBootstrapEntry(value: z.JSONType | undefined) {
  if (!isNamedEntry(value)) throw new TypeError("Expected a bootstrap entry with a string id and name");
  return value;
}

export function namedBootstrapEntries(values: z.JSONType | undefined) {
  if (!Array.isArray(values) || !values.every(isNamedEntry)) throw new TypeError("Expected bootstrap entries with string ids and names");
  return values;
}
