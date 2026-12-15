// Quick capture: any property of the target database (#821).
//
//   GET /api/capture/fields?target=…   the properties the person may set in
//                                      a capture there, with what a picker
//                                      needs (options, members, whether a
//                                      relation takes one record)
//   GET /api/capture/records?target=…&field=…&q=…
//                                      records of a relation property's
//                                      database by title, only those the
//                                      person may read
//
// The capture window shows "+ Eigenschaft" with these; the values travel
// with the save (`fields` of POST /api/capture/save) and are checked here
// again with the person's rights (captureFieldCells) – read-only, hidden,
// AI, formula, rollup and other computed properties are never taken. The
// same record lookup gives the shorthand ">Title" its candidates
// (relationProperties: only titles that can match the text).
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { database } from "@/modules/databases/database-row";
import { ct } from "@/modules/platform/content-locale";
import { validateCellPatch } from "@/modules/databases/database-operations";
import { isMultiPerson } from "@/modules/database-model/person-values";
import { localToInstant, validZone } from "@/modules/shared/date-values";
import { MAX_SHORTHAND_OPTIONS, norm, shorthandUses, type CaptureMember, type CaptureProperty, type ShorthandUse } from "@/modules/database-model/capture-parse";
import { capturableFields, MAX_SCANNED, readableRecords } from "./capture-relations";
import type { Identity, Page, Row } from "@/modules/shared/types";

export { CAPTURE_FIELD_TYPES, capturableFields, relationProperties } from "./capture-relations";
const MAX_RECORDS = 20;
export const MAX_CAPTURE_FIELDS = 30;
const wallTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

// ---- GET /api/capture/fields ----

// `properties`: what the shorthand parser gets for the target
// (captureProperties()); each select and multi-select says what the parser
// uses it for (`shorthand`, by the parser's own shorthandUses()), so the
// capture window suggests as "#tag" only options a save takes as a tag:
// those of `shorthandTags` (in the order the parser tries them), the first
// `shorthandOptions` of each.
export async function captureFieldsOf(user: Identity, page: Page, members: () => Promise<CaptureMember[]>, properties: CaptureProperty[]) {
  if (page.kind !== "database") return { fields: [], members: [] };
  const list = await capturableFields(user, page);
  const uses = shorthandUses(properties);
  const listed = new Set(list.map((x) => x.field.id));
  const useOf = (id: string): ShorthandUse | null => (uses.priority?.id === id ? "priority" : uses.tags.some((t) => t.id === id) ? "tag" : null);
  const fields = await Promise.all(
    list.map(async ({ field: f, target }) => ({
      id: f.id,
      name: f.name,
      type: f.type,
      ...((f.type === "select" || f.type === "multiselect") && { options: (f.options || []).slice(0, 500), shorthand: useOf(f.id) }),
      ...(f.type === "date" && !!f.noTime && { noTime: true }),
      // The capture window shows times in 24 hours unless the property shows 12 (#867).
      ...(f.type === "date" && f.timeFormat === "12" && { timeFormat: "12" }),
      ...(f.type === "person" && { multiple: isMultiPerson(f) }),
      ...(f.type === "number" && { ...(!!f.format && { format: f.format }), ...(!!f.unit && { unit: f.unit }) }),
      ...(!!target && { multiple: !f.parent, relation: { title: target.page.title || "" } }),
    })),
  );
  return {
    fields,
    shorthandTags: uses.tags.filter((t) => listed.has(t.id)).map((t) => t.id),
    shorthandOptions: MAX_SHORTHAND_OPTIONS,
    // For a person property: the workspace's members (as the shorthand's @name).
    members: list.some((x) => x.field.type === "person") ? (await members()).map((m) => ({ id: m.id, name: m.name || m.email })) : [],
  };
}

// ---- GET /api/capture/records ----

export const recordsQuery = z.object({ field: z.string().min(1).max(200), q: z.string().max(200).default("") });
export async function captureRecordsOf(user: Identity, page: Page, raw: Parameters<typeof recordsQuery.parse>[0]) {
  const input = recordsQuery.parse(raw);
  if (page.kind !== "database") throw new HttpError(400, ct("Hier gibt es keine Eigenschaften.", "There are no properties here."));
  const found = (await capturableFields(user, page)).find((x) => x.field.id === input.field && x.target);
  if (!found?.target) throw new HttpError(404, ct("Eigenschaft nicht gefunden.", "Property not found."));
  const words = norm(input.q).split(" ").filter(Boolean);
  const records = await readableRecords(user, found.target, (key) => words.every((w) => key.includes(w)), words.length ? MAX_SCANNED : MAX_RECORDS);
  const wanted = words.join(" ");
  // The exact title first, then titles starting with the words, then the rest.
  const rank = (key: string) => (!wanted ? 0 : key === wanted ? 0 : key.startsWith(wanted) ? 1 : 2);
  return {
    records: records
      .map((r, index) => ({ r, index }))
      .sort((a, b) => rank(a.r.key) - rank(b.r.key) || a.index - b.index)
      .slice(0, MAX_RECORDS)
      .map(({ r }) => ({ id: r.id, title: r.title })),
  };
}

// ---- Saving: `fields` ----

// The values the person set with "+ Eigenschaft", checked one by one with
// their rights (validateCellPatch: options, members, records they may read,
// dates, numbers). A value that does not fit is left out and named in
// `skipped`, the capture is saved anyway – it may have waited offline.
// A date with a time is the capturing computer's wall time in `zone`.
export async function captureFieldCells(user: Identity, page: Page, input: Row["cells"], zone?: string | null) {
  const cells: Row["cells"] = {};
  const skipped: string[] = [];
  const entries = Object.entries(input).slice(0, MAX_CAPTURE_FIELDS);
  if (!entries.length || page.kind !== "database") return { cells, skipped };
  const allowed = new Map((await capturableFields(user, page)).map((x) => [x.field.id, x.field]));
  const fields = (await database(page.id)).fields;
  for (const [key, value] of entries) {
    const f = allowed.get(key);
    if (!f) {
      skipped.push(fields.find((x) => x.id === key)?.name || key.slice(0, 100));
      continue;
    }
    // An empty value sets nothing.
    if (value === null || value === "" || (Array.isArray(value) && !value.length)) continue;
    try {
      const local = f.type === "date" ? wallTime.safeParse(value).data : undefined;
      const cell = local ? (zone && validZone(zone) && !f.noTime ? localToInstant(local, zone, "earlier") : local.slice(0, 10)) : value;
      Object.assign(cells, await validateCellPatch(user, page, fields, { [key]: cell }));
    } catch {
      // Not a value of this property for this person (or a time that
      // does not exist in the zone).
      skipped.push(f.name);
    }
  }
  return { cells, skipped };
}
