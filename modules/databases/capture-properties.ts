// The properties of a database the capture shorthand may fill: those the
// person may write (modules/database-model/visible-fields.ts readableDatabase
// and modules/record-access/field-access.ts readOnlyFieldIds gate them; a
// date goes into the database's due date,
// modules/database-model/database-settings-schema.ts writableDueField). Cut
// out of ./desktop-capture.ts, which re-exports it: the mobile capture, My
// tasks and the AI capture suggestion read it without loading the desktop
// capture (and the API it drives).
import { database } from "@/modules/databases/database-row";
import { readableDatabase } from "@/modules/database-model/visible-fields";
import { readOnlyFieldIds } from "@/modules/record-access/field-access";
import { writableDueField } from "@/modules/database-model/database-settings-schema";
import { MAX_SHORTHAND_OPTIONS, type CaptureProperty } from "@/modules/database-model/capture-parse";
import type { Identity, Page, View } from "@/modules/shared/types";

const PROPERTY_TYPES = ["date", "select", "multiselect", "person", "url", "files"];

// The properties of a database the shorthand may fill: those the person may
// write. A date goes into the database's due date (writableDueField(),
// #248): date properties carry `due`, none of them true for "no due date"
// or when the chosen property is hidden or read-only for the person.
export async function captureProperties(user: Identity, page: Page): Promise<CaptureProperty[]> {
  const stored = await database(page.id);
  const fields = (await readableDatabase(user, page, stored)).fields;
  const readOnly = new Set(await readOnlyFieldIds(user, page, fields));
  const writable = fields.filter((f) => PROPERTY_TYPES.includes(f.type) && !readOnly.has(f.id) && !f.ai);
  const due = writableDueField(stored.fields, stored.settings, writable);
  return writable.map((f) => {
    const end = f.type === "date" ? pairedDateField(stored.views || [], f.id, "dateField", writable) : undefined;
    const start = f.type === "date" && f.id === due?.id ? pairedDateField(stored.views || [], f.id, "endDateField", writable) : undefined;
    return {
      id: f.id,
      name: f.name,
      type: f.type,
      ...(!!f.options && { options: f.options.slice(0, MAX_SHORTHAND_OPTIONS) }),
      ...(f.type === "date" && { due: f.id === due?.id, ...(!!f.noTime && { noTime: true }), ...(!!end && { end }), ...(!!start && { start }) }),
    };
  });
}
// The default view wins, then calendar views, with ties in stored view order.
function pairedDateField(views: View[], fieldId: string, source: "dateField" | "endDateField", writable: { id: string; type: string }[]) {
  const other = source === "dateField" ? "endDateField" : "dateField";
  const rank = (v: View) => (v.default ? 0 : v.type === "calendar" ? 1 : 2);
  const paired = views
    .filter((v) => (v.type === "calendar" || v.type === "timeline") && v[source] === fieldId)
    .sort((a, b) => rank(a) - rank(b))
    .map((v) => v[other]);
  return paired.find((id) => id && id !== fieldId && writable.some((f) => f.id === id && f.type === "date"));
}
