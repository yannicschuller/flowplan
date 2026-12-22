// What becomes of a link check's results (#1176, lib/link-check.ts), on the
// person's request (command rows.linkCheck): new addresses taken over, and
// the state and the day written into properties – existing ones, or new ones
// made with the first records. A record whose link changed since the check
// is left alone.
import { z } from "zod";
import { rowChanged } from "./automations";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { all, id, nowText, run, sql } from "./db";
import { addImportedOptions, validateCellPatch } from "./database-operations";
import { validDateValue } from "./date-values";
import { hiddenFieldsFor } from "./field-access";
import { linkField, linkValue } from "./link-check";
import { LINK_STATE_NAMES, LINK_STATES, LINK_WRITE_BATCH, type LinkState } from "./link-check-states";
import { rowRoleResolver } from "./row-access";
import { isTagField } from "./tag-fields";
import type { OptionColor } from "./option-colors";
import type { Field, Identity, Page } from "./types";
import { webHref } from "./cell-links";

const COLORS: Record<LinkState, OptionColor> = { ok: "green", redirected: "blue", broken: "red", unclear: "yellow" };
// An existing property by id, or `true`: a new one.
const target = z.union([z.string().min(1).max(100), z.literal(true)]).optional();
const inputSchema = z.object({
  fieldId: z.string().min(1).max(100),
  stateField: target,
  dateField: target,
  // The day of the check where the person is.
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(validDateValue).optional(),
  rows: z
    .array(z.object({ id: z.uuid(), value: z.string().min(1).max(2000), state: z.enum(LINK_STATES).optional(), address: z.string().min(1).max(2000).optional() }).strict())
    .min(1)
    .max(LINK_WRITE_BATCH),
});

function freeName(fields: Field[], name: string) {
  const taken = new Set(fields.map((f) => f.name.trim().toLowerCase()));
  let next = name;
  for (let n = 2; taken.has(next.toLowerCase()); n++) next = `${name} ${n}`;
  return next;
}
// The option for a state: one the property has already, in either
// language, else the name in the person's language.
function optionFor(field: Field, state: LinkState) {
  const names = [ct(...LINK_STATE_NAMES[state]), ...LINK_STATE_NAMES[state]];
  const options = new Map((field.options || []).map((o) => [o.trim().toLowerCase(), o]));
  return names.map((n) => options.get(n.toLowerCase())).find((o) => o !== undefined) ?? names[0];
}

// `page` is writable for this person and unlocked (lib/api.ts write()).
export async function writeLinkResults(user: Identity, page: Page, stored: Field[], input: unknown) {
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  const { fieldId, stateField, dateField, date, rows } = inputSchema.parse(input);
  const link = linkField(stored, await hiddenFieldsFor(user, page, stored), fieldId);
  let fields = stored;
  // New properties of the check, at the end; written once below.
  const resolve = (choice: string | true | undefined, type: "select" | "date") => {
    if (choice === undefined) return undefined;
    if (choice === true) {
      const field: Field =
        type === "select"
          ? {
              id: id(),
              name: freeName(fields, ct("Link-Status", "Link status")),
              type,
              options: (["ok", "redirected", "broken", "unclear"] as const).map((s) => ct(...LINK_STATE_NAMES[s])),
              optionColors: Object.fromEntries((["ok", "redirected", "broken", "unclear"] as const).map((s) => [ct(...LINK_STATE_NAMES[s]), COLORS[s]])),
            }
          : { id: id(), name: freeName(fields, ct("Link geprüft am", "Link checked on")), type, noTime: true };
      fields = [...fields, field];
      return field;
    }
    const field = fields.find((f) => f.id === choice);
    if (!field || field.type !== type || isTagField(field)) throw new HttpError(400, "Eigenschaft kann nicht bearbeitet werden.");
    return field;
  };
  const state = resolve(stateField, "select");
  const day = resolve(dateField, "date");
  if (day && !date) throw new HttpError(400, "Ungültige Eingabe.");

  const byId = new Map((await all<{ id: string; cells: string; access: string; created_by: string | null }>(
    `SELECT id,cells,access,created_by FROM rows WHERE page_id=? AND id IN ${sql.jsonValues()}${sql.forUpdate()}`,
    page.id,
    JSON.stringify(rows.map((r) => r.id)),
  )).map((r) => [r.id, r]));
  const roleOf = await rowRoleResolver(user, page);
  const changes = rows.flatMap((r) => {
    const row = byId.get(r.id);
    const role = row && roleOf(row);
    if (!row || !role || role === "viewer") return [];
    const before = JSON.parse(row.cells) as Record<string, unknown>;
    if (linkValue(before, link) !== r.value) return [];
    const address = r.address === undefined ? undefined : webHref(r.address);
    if (address === null) throw new HttpError(400, "Ungültige Adresse.");
    const cells: Record<string, unknown> = {
      ...(address ? { [link.id]: address } : {}),
      ...(state && r.state ? { [state.id]: optionFor(state, r.state) } : {}),
      ...(day ? { [day.id]: date } : {}),
    };
    return Object.keys(cells).length ? [{ row, before, cells }] : [];
  });
  // Options an existing select property lacks.
  if (state) {
    const missing = new Set(changes.map((c) => c.cells[state.id]).filter((v): v is string => typeof v === "string"));
    if ([...missing].some((v) => !state.options?.includes(v))) {
      fields = addImportedOptions(fields, [...missing].map((v) => ({ [state.id]: v }))).fields;
    }
  }
  if (fields !== stored) await run("UPDATE databases SET fields=?,version=version+1 WHERE page_id=?", JSON.stringify(fields), page.id);
  let changed = 0;
  for (const { row, before, cells } of changes) {
    // Checks the person may change these properties, and the values.
    const patch = await validateCellPatch(user, page, fields, cells, before);
    const after = { ...before, ...patch };
    const text = JSON.stringify(after);
    if (text === JSON.stringify(before)) continue;
    if (text.length > 200000) throw new HttpError(413, "Datensatz zu groß.");
    await run("UPDATE rows SET cells=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?", text, nowText(), user.id, row.id);
    await rowChanged(user, page, row.id, before, after, fields);
    changed++;
  }
  if (changed) await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), page.id);
  return {
    changed,
    // Not there any more, not theirs to change, or with another link now.
    skipped: rows.length - changes.length,
    ...(state ? { stateField: state.id } : {}),
    ...(day ? { dateField: day.id } : {}),
  };
}
