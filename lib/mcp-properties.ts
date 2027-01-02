// Database properties through MCP (#912): create_page with own properties,
// add_property, update_property and delete_property (lib/mcp.ts). Every
// change is the command the property dialog of a database sends
// ("database.update" with the whole list of properties, lib/api.ts), so the
// same checks apply: edit rights, locked pages, at most 80 properties, the
// title rules, option renames that take the records along, relations,
// rollups, AI properties, hidden properties kept as they are. What the
// dialog checks in the browser before it sends (formulas) is checked here.
import { DESCRIPTION_MAX } from "./field-descriptions";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { HttpError } from "./auth";
import { command, database } from "./api";
import { databaseSnapshot } from "./database-operations";
import { holdsValues } from "./removed-field-values";
import { readableDatabase } from "./field-access";
import { dateFormats, FORMULA_DATE_FORMAT, formulaFormats, numberFormats } from "./field-format";
import { LINK_FORMAT, linkIconOffered } from "./cell-links";
import { FORMULA_MAX_LENGTH, rewriteFormulaReferences, validateFormula } from "./formula";
import { OPTION_COLORS } from "./option-colors";
import { carrySections, cleanSections, foldSectionName, MAX_OPTION_SECTIONS, MAX_SECTION_NAME } from "./option-sections";
import { cleanOptions, type OptionRename } from "./option-renames";
import { BUTTON_LABEL_MAX } from "./record-button";
import { requirePage } from "./permissions";
import { rollupAggregates } from "./rollups";
import { suggestedPrefix } from "./ticket-ids";
import { TAKEOVER_TYPES } from "./ticket-numbers";
import { userLocale } from "./user-locale";
import type { Field, FieldType, Identity, Page } from "./types";

// The types a property can get through MCP. Progress, time and sprint
// properties need the subtask, time tracking or sprint settings of the
// database and are set up in Flowplan.
export const PROPERTY_TYPES = [
  "text",
  "number",
  "date",
  "select",
  "multiselect",
  "checkbox",
  "url",
  "email",
  "phone",
  "checklist",
  "person",
  "relation",
  "rollup",
  "formula",
  "files",
  "id",
  "aliases",
  "created_at",
  "updated_at",
  "created_by",
  "updated_by",
  "button",
] as const satisfies readonly FieldType[];
export const PROPERTY_TYPE_TEXT =
  "Types: text (formatted text; the title is plain text), number, date, select (one option – also for a status), multiselect (several options or tags), checkbox, url, email, phone, checklist, person, relation (records of a database), rollup (a value computed over a relation), formula, files, id (a ticket number like WEB-12), aliases (other names of the record, one per database), created_at, updated_at, created_by, updated_by (filled automatically), button (no value: pressing it in a record runs the automations and workflows with this button as their trigger; command row.button).";

// Which setting fits which type.
const SETTING_TYPES: Record<string, readonly FieldType[]> = {
  options: ["select", "multiselect"],
  optionColors: ["select", "multiselect"],
  optionSections: ["select", "multiselect"],
  renameOptions: ["select", "multiselect"],
  tagOptions: ["multiselect"],
  format: ["number", "formula", "date", "created_at", "updated_at"],
  decimals: ["number", "formula", "rollup"],
  unit: ["number", "formula"],
  linkDisplay: ["url", "formula"],
  noTime: ["date"],
  timeFormat: ["date", "created_at", "updated_at"],
  multiple: ["person"],
  relationDatabaseId: ["relation"],
  showWithSubPages: ["relation"],
  twoWay: ["relation"],
  inverseName: ["relation"],
  relationProperty: ["rollup"],
  rollupProperty: ["rollup"],
  aggregate: ["rollup"],
  formula: ["formula"],
  prefix: ["id"],
  buttonLabel: ["button"],
  nextNumber: ["id"],
  keepNumbers: ["id"],
  keepOldValues: ["id"],
};
const option = z.string().trim().min(1).max(100);
export const propertySettings = {
  description: z.string().trim().max(DESCRIPTION_MAX).optional().describe("every type: what the property is for, shown at its name (empty removes it)"),
  options: z.array(option).max(1000).optional().describe("select/multiselect: the options in their order (replaces the list)"),
  optionColors: z
    .record(option, z.enum(OPTION_COLORS))
    .optional()
    .describe(`select/multiselect: a colour per option (${OPTION_COLORS.join(", ")}); new options without one get the next free colour`),
  optionSections: z
    .array(z.object({ name: z.string().trim().min(1).max(MAX_SECTION_NAME), options: z.array(option).max(1000) }))
    .max(MAX_OPTION_SECTIONS)
    .optional()
    .describe(
      "select/multiselect with own options: named sections of the options in their order, e.g. To-do, In progress, Complete (replaces the sections; [] removes them, the options stay). Options of the property only, each in one section; the others stand after all sections",
    ),
  tagOptions: z.boolean().optional().describe("multiselect: the workspace's tags are the options (a new value creates a tag)"),
  format: z
    .string()
    .max(40)
    .optional()
    .describe(
      `number/formula: "" (plain number), ${Object.keys(numberFormats).filter(Boolean).join(", ")}; formula only: link (a text result that is an http(s) address shows as a clickable link), date (a date or timestamp result shows like a date property in the standard format, times in the reader's 12/24-hour setting; values, exports and the API keep the ISO value); date/created_at/updated_at: "" (short), ${Object.keys(dateFormats).filter(Boolean).join(", ")}`,
    ),
  decimals: z.number().int().min(0).max(10).optional().describe("number/formula/rollup: fixed number of decimal places"),
  unit: z.string().trim().max(12).optional().describe("number/formula: own unit such as kg (not for currencies and percent); empty removes it"),
  linkDisplay: z
    .enum(["text", "icon"])
    .optional()
    .describe(
      'url, or formula with format link: "icon" shows each http(s) address as a small clickable icon chosen by its file extension (pdf, image, document, spreadsheet, presentation, archive, audio, video, else a link icon), the full address as tooltip; "text" (default) shows the address. Values, exports and the API keep the address',
    ),
  noTime: z.boolean().optional().describe("date: only a day, no time of day"),
  timeFormat: z.enum(["24", "12"]).optional().describe("date/created_at/updated_at: 24- or 12-hour clock"),
  multiple: z.boolean().optional().describe("person: several people per record"),
  relationDatabaseId: z.uuid().optional().describe("relation: page ID of the database it links to (in the same workspace; the database itself for links between its own records)"),
  showWithSubPages: z.boolean().optional().describe("relation: the linked records also show below the record's sub-pages, under the property's name (display only)"),
  relationProperty: z.string().max(500).optional().describe("rollup: the relation property of this database (name or ID)"),
  rollupProperty: z.string().max(500).optional().describe("rollup: the property of the linked database to compute over (name or ID); not needed for aggregate count"),
  aggregate: z.enum(rollupAggregates).optional().describe("rollup: what to compute (default count)"),
  buttonLabel: z.string().trim().max(BUTTON_LABEL_MAX).optional().describe("button: its text (default: the property's name)"),
  formula: z
    .string()
    .max(FORMULA_MAX_LENGTH)
    .optional()
    .describe("formula: the expression as in Flowplan's formula editor, properties as {Name} or prop(\"Name\"), e.g. {Price} * {Quantity} or if({Done}, \"✓\", \"\"); read_page shows formulas in the prop(\"Name\") form"),
  prefix: z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/).optional().describe("id: the ticket prefix in capitals, e.g. WEB for WEB-12 (default: from the database's title)"),
};
// Only for update_property (#1087).
export const ticketNumberSettings = {
  nextNumber: z
    .number()
    .int()
    .min(1)
    .max(9999999)
    .optional()
    .describe("id: the number the next new record gets – at least the highest number a record has + 1 (see nextNumber in the properties)"),
  keepNumbers: z
    .boolean()
    .optional()
    .describe(
      "With type id on a text or number property: its values (17, 0042, PRJ-17) become the records' ticket numbers; empty or unreadable values and repeated numbers get new numbers after the highest, and new records continue after it. References like PRJ-17 in text then point at whichever record has that number. The database before is kept as a version. Without it the records keep their numbers",
    ),
  keepOldValues: z.boolean().optional().describe("With keepNumbers: keep the old values in a new text property \"<name> (old)\" (default true)"),
};
const name = z.string().trim().min(1).max(200);
export const propertySpec = z.object({
  name: name.describe("Property name (unique in the database)"),
  type: z.enum(PROPERTY_TYPES),
  ...propertySettings,
});
export type PropertySpec = z.infer<typeof propertySpec>;
export type PropertyChange = Partial<PropertySpec> & {
  renameOptions?: { from: string; to: string }[];
  position?: number;
  // The ticket number (#1087): the number of the next new record, and on
  // converting a text or number property, whether its values become the
  // numbers (the old values kept in a new text property unless
  // keepOldValues is false).
  nextNumber?: number;
  keepNumbers?: boolean;
  keepOldValues?: boolean;
};

const fold = (text: string) => text.trim().toLocaleLowerCase();
// A property by its ID or its name (letter case aside).
export function findProperty(fields: Field[], key: string): Field {
  const found = fields.find((f) => f.id === key) || fields.find((f) => fold(f.name) === fold(key));
  if (!found)
    throw new HttpError(
      404,
      `Die Eigenschaft „${key}“ gibt es in dieser Datenbank nicht. Vorhanden: ${fields.map((f) => f.name).join(", ")}.`,
    );
  return found;
}
function assertUniqueName(fields: Field[], wanted: string, self?: string) {
  if (fields.some((f) => f.id !== self && fold(f.name) === fold(wanted)))
    throw new HttpError(400, `Die Eigenschaft „${wanted.trim()}“ gibt es schon.`);
}
// Settings that do not belong to the type are refused, so a typo in the
// type does not go by unnoticed.
function assertSettings(type: FieldType, change: PropertyChange) {
  for (const [key, types] of Object.entries(SETTING_TYPES))
    if ((change as Record<string, unknown>)[key] !== undefined && !types.includes(type))
      throw new HttpError(400, `Die Einstellung „${key}“ passt nicht zum Typ „${type}“.`);
  if (change.format !== undefined) {
    const formats = ["date", "created_at", "updated_at"].includes(type) ? dateFormats : type === "formula" ? formulaFormats : numberFormats;
    if (!Object.hasOwn(formats, change.format))
      throw new HttpError(400, `Unbekanntes Format „${change.format}“ für den Typ „${type}“.`);
  }
}
// The plain settings of a change on the property (relations, rollups and
// formulas follow in links()).
function applySettings(field: Field, change: PropertyChange) {
  if (change.description !== undefined) field.description = change.description || undefined;
  if (change.options !== undefined) field.options = cleanOptions(change.options);
  if (change.optionColors !== undefined) field.optionColors = { ...field.optionColors, ...change.optionColors };
  // Sections by name (#2144): one that stays keeps its id, and with it the
  // filters on it. Options given by section alone are in the order given.
  if (change.optionSections !== undefined) {
    const old = field.optionSections || [];
    const named = change.optionSections.map((s) => ({
      id: old.find((o) => foldSectionName(o.name) === foldSectionName(s.name))?.id ?? randomUUID(),
      name: s.name,
      options: cleanOptions(s.options),
    }));
    const unknown = named.flatMap((s) => s.options).find((o) => !field.options?.includes(o));
    if (unknown !== undefined) throw new HttpError(400, `Die Option „${unknown}“ gibt es in „${field.name}“ nicht.`);
    if (change.options === undefined) field.options = cleanOptions([...named.flatMap((s) => s.options), ...(field.options || [])]);
    field.optionSections = cleanSections(named, field.options || []);
  }
  if (change.tagOptions !== undefined) field.tagOptions = change.tagOptions || undefined;
  if (change.format !== undefined) field.format = change.format || undefined;
  if (change.decimals !== undefined) field.decimals = change.decimals;
  if (change.unit !== undefined) field.unit = change.unit || undefined;
  // "Als Symbol" (#1079): URL properties and formulas with "Link" only; it
  // goes when the format or the type no longer fits.
  if (change.linkDisplay !== undefined) field.linkDisplay = change.linkDisplay === "icon" ? "icon" : undefined;
  if (field.linkDisplay && !linkIconOffered(field)) {
    if (change.linkDisplay === "icon") throw new HttpError(400, "Die Darstellung „icon“ braucht bei Formeln das Format „link“.");
    delete field.linkDisplay;
  }
  if (change.noTime !== undefined) field.noTime = change.noTime || undefined;
  if (change.timeFormat !== undefined) field.timeFormat = change.timeFormat;
  if (change.multiple !== undefined) field.multiPerson = change.multiple || undefined;
  if (change.relationDatabaseId !== undefined) field.relationPage = change.relationDatabaseId;
  if (change.showWithSubPages !== undefined) field.showWithSubPages = change.showWithSubPages || undefined;
  if (change.aggregate !== undefined) field.aggregate = change.aggregate;
  if (change.prefix !== undefined) field.prefix = change.prefix;
  if (change.buttonLabel !== undefined) field.buttonLabel = change.buttonLabel || undefined;
  if (field.type === "select" || field.type === "multiselect") field.options ??= [];
  // Colours only for options the property has (#242).
  if (field.optionColors)
    field.optionColors = Object.fromEntries(Object.entries(field.optionColors).filter(([o]) => field.options?.includes(o)));
}
// Rollups and formulas name other properties: resolved once every
// property of the list is there.
async function links(user: Identity, page: Page, fields: Field[], field: Field, change: PropertyChange) {
  if (field.type === "relation" && !field.relationPage)
    throw new HttpError(400, "Eine Relation braucht die Zieldatenbank (relationDatabaseId).");
  if (field.type === "rollup") {
    if (change.relationProperty !== undefined) {
      const relation = findProperty(fields, change.relationProperty);
      if (relation.type !== "relation")
        throw new HttpError(400, `„${relation.name}“ ist keine Relation.`);
      field.relationField = relation.id;
    }
    const relation = fields.find((f) => f.id === field.relationField && f.type === "relation");
    if (!relation?.relationPage) throw new HttpError(400, "Für den Rollup zuerst eine Relation wählen.");
    if (change.rollupProperty !== undefined) {
      const targetFields =
        relation.relationPage === page.id
          ? fields
          : (await readableDatabase(user, await requirePage(user, relation.relationPage), await database(relation.relationPage))).fields;
      try {
        field.rollupField = findProperty(targetFields, change.rollupProperty).id;
      } catch {
        throw new HttpError(400, `Die Eigenschaft „${change.rollupProperty}“ gibt es in der verknüpften Datenbank nicht.`);
      }
    }
    field.aggregate ??= "count";
  }
  if (field.type === "formula") {
    const source = change.formula ?? (field.formula ? rewriteFormulaReferences(field.formula, fields, "display") : "");
    // As the property dialog checks it before saving: every property it
    // names exists, stored by ID so a rename keeps it.
    const problem = validateFormula(source, fields.flatMap((f) => [f.id, f.name]));
    if (problem) throw new HttpError(400, problem.message);
    const stored = rewriteFormulaReferences(source, fields, "store");
    if (stored.length > FORMULA_MAX_LENGTH) throw new HttpError(400, "Die Formel enthält zu viele Eigenschaftsbezüge.");
    field.formula = stored;
  }
}
function newField(page: Page, spec: PropertySpec): Field {
  assertSettings(spec.type, spec);
  const field: Field = { id: randomUUID(), name: spec.name, type: spec.type };
  // A ticket number starts with a prefix from the database's title, as in the dialog.
  if (spec.type === "id" && !spec.prefix) field.prefix = suggestedPrefix(page.title);
  applySettings(field, spec);
  return field;
}

// The database as this person sees it, with the version to write against.
async function current(user: Identity, page: Page) {
  const stored = await database(page.id);
  const readable = await readableDatabase(user, page, stored);
  return { version: stored.version, views: stored.views, fields: readable.fields.map((f) => structuredClone(f)) };
}
async function save(
  user: Identity,
  page: Page,
  db: Awaited<ReturnType<typeof current>>,
  fields: Field[],
  extra: { optionRenames?: OptionRename[]; relation?: Record<string, unknown>; ticketTakeover?: { fieldId: string; copyName?: string } } = {},
  withinTransaction = false,
) {
  await command(
    user,
    { action: "database.update", pageId: page.id, version: db.version, fields, views: db.views, ...extra },
    withinTransaction,
  );
}
const place = (fields: Field[], field: Field, position?: number) => {
  const at = position === undefined ? fields.length : Math.min(Math.max(position, 1), fields.length);
  fields.splice(at, 0, field);
};

// A new database's properties (create_page): the title stays, the list
// takes the place of the default ones. Inside the transaction of the
// page's creation.
export async function setUpProperties(user: Identity, page: Page, specs: PropertySpec[]) {
  const db = await current(user, page);
  const fields = db.fields.slice(0, 1);
  const added: [Field, PropertySpec][] = [];
  for (const spec of specs) {
    assertUniqueName(fields, spec.name);
    const field = newField(page, spec);
    fields.push(field);
    added.push([field, spec]);
  }
  for (const [field, spec] of added) await links(user, page, fields, field, spec);
  await save(user, page, db, fields, {}, true);
}

export async function addProperty(
  user: Identity,
  page: Page,
  spec: PropertySpec & { position?: number; twoWay?: boolean; inverseName?: string },
) {
  const db = await current(user, page);
  assertUniqueName(db.fields, spec.name);
  const field = newField(page, spec);
  const fields = [...db.fields];
  place(fields, field, spec.position);
  await links(user, page, fields, field, spec);
  // A two-way relation (lib/two-way-relations.ts): the linked database
  // gets the property back, as "In beide Richtungen" in the dialog.
  const relation =
    spec.twoWay && field.relationPage
      ? {
          fieldId: field.id,
          enabled: true,
          name: spec.inverseName?.trim() || page.title.slice(0, 100),
          targetVersion: field.relationPage === page.id ? db.version : (await database(field.relationPage)).version,
        }
      : undefined;
  await save(user, page, db, fields, relation ? { relation } : {});
  return field.id;
}

export async function updateProperty(user: Identity, page: Page, key: string, change: PropertyChange) {
  const db = await current(user, page);
  const old = findProperty(db.fields, key);
  const type = change.type ?? old.type;
  if (change.name !== undefined) assertUniqueName(db.fields, change.name, old.id);
  assertSettings(type, change);
  if (change.position !== undefined && db.fields[0]?.id === old.id)
    throw new HttpError(400, "Der Titel bleibt die erste Eigenschaft.");
  let field: Field = structuredClone(old);
  if (change.name !== undefined) field.name = change.name;
  if (type !== old.type) {
    // Another type as in the dialog: no AI or parent relation any more,
    // no default; a ticket number gets a prefix. Values the new type can hold are converted (lib/type-conversion.ts).
    const { ai: _ai, parent: _parent, defaultValue: _default, ...rest } = field;
    field = { ...rest, type };
    // "Link" is a format of formulas only (#1047).
    if (field.format === LINK_FORMAT && type !== "formula") delete field.format;
    // So is "date" (#1385).
    if (field.format === FORMULA_DATE_FORMAT && type !== "formula") delete field.format;
    if (type === "id" && !field.prefix && change.prefix === undefined) field.prefix = suggestedPrefix(page.title);
  }
  // Renamed options take their records, views and defaults along (the
  // dialog's "Einträge anpassen").
  const renames: OptionRename[] = [];
  if (change.renameOptions?.length) {
    const before = old.options || [];
    let options = change.options !== undefined ? cleanOptions(change.options) : [...before];
    for (const { from, to } of change.renameOptions) {
      if (!before.includes(from)) throw new HttpError(400, `Die Option „${from}“ gibt es in „${old.name}“ nicht.`);
      if (change.options === undefined) options = options.map((o) => (o === from ? to : o));
      renames.push({ field: old.id, from, to: to.trim() });
    }
    change = { ...change, options: [...new Set(options)] };
    // A renamed option keeps its colour.
    if (old.optionColors)
      field.optionColors = Object.fromEntries(
        Object.entries(old.optionColors).map(([o, c]) => [renames.find((r) => r.from === o)?.to ?? o, c]),
      );
    // …and its section.
    field.optionSections = carrySections(old.optionSections, renames, before);
  }
  applySettings(field, change);
  const fields = db.fields.map((f) => (f.id === old.id ? field : f));
  if (change.position !== undefined) {
    fields.splice(fields.indexOf(field), 1);
    place(fields, field, change.position);
  }
  // A formula is checked again when its expression or its type changes.
  if (!(field.type === "formula" && change.formula === undefined && type === old.type)) await links(user, page, fields, field, change);
  if (change.keepNumbers && !(type === "id" && old.type !== "id" && TAKEOVER_TYPES.includes(old.type)))
    throw new HttpError(400, "Nummern übernimmt nur eine Text- oder Zahl-Eigenschaft, die zur Ticketnummer wird.");
  const ticketTakeover = change.keepNumbers
    ? {
        fieldId: old.id,
        ...(change.keepOldValues === false ? {} : { copyName: `${field.name.slice(0, 190)} ${(await userLocale(user.id)) === "de" ? "(alt)" : "(old)"}` }),
      }
    : undefined;
  await save(user, page, db, fields, { ...(renames.length ? { optionRenames: renames } : {}), ...(ticketTakeover ? { ticketTakeover } : {}) });
  if (change.nextNumber !== undefined) await command(user, { action: "ticket.next", pageId: page.id, next: change.nextNumber });
  return field.id;
}

export async function deleteProperty(user: Identity, page: Page, key: string) {
  const db = await current(user, page);
  const gone = findProperty(db.fields, key);
  if (db.fields[0]?.id === gone.id) throw new HttpError(400, "Die Titel-Eigenschaft lässt sich nicht löschen.");
  // The database as it was is kept as a version (Versionsverlauf →
  // Wiederherstellen): with the property and its values. In the browser
  // the same deletion can be undone right after it. With values,
  // database.update keeps that version itself before dropping them
  // (lib/removed-field-values.ts).
  if (!(await holdsValues(page.id, [gone.id]))) await databaseSnapshot(user, page);
  await save(user, page, db, db.fields.filter((f) => f.id !== gone.id));
  return gone;
}
