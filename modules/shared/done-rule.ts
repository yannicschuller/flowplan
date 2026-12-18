// "Done" and "due" of a database's settings, and the rules that read them: which
// property says a record is done, which date it is due. In shared because
// notifications read them (modules/notifications/page-reminders.ts,
// notification-events.ts, notification-targets.ts); the database settings
// (modules/database-model/database-settings-schema.ts) re-export them.
import { z } from "zod";
import type { Field, Row } from "@/modules/shared/record-types";

const fid = z.string().min(1).max(500);
const optionValue = z.string().max(100);

export const doneSchema = z.object({ field: fid, values: z.array(optionValue).max(50) });
// The date a record is due (#248): a date property, or none at all ("the
// dates of this database are no deadlines"). Not set: guessed by name.
export const dueSchema = z.union([z.object({ field: fid }).strict(), z.object({ none: z.literal(true) }).strict()]);

// What these rules read of a database's settings (DatabaseSettings has more).
export type DoneDueSettings = { done?: z.infer<typeof doneSchema>; due?: z.infer<typeof dueSchema> };

// Names are compared lower-case and without accents ("Échéance" →
// "echeance", "gelöst" → "gelost"), so either spelling matches.
export const plainName = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

// Statuses that mean "finished", when nothing is configured: German,
// English, French, Italian, Spanish, Chinese and Japanese. Only words that clearly
// mean done – "Expiré"/"Abgelaufen" does not (an expired voucher is not a
// finished task); such databases set it under "Status rules and done".
const DONE_WORDS = new RegExp(
  "^(?:" +
    [
      "erledigt|fertig|abgeschlossen|gelost|geloest|geschlossen",
      "done|closed|resolved|complete|completed",
      "termine|terminee|fait|faite|fini|finie|clos|close|cloture|cloturee|ferme|fermee|resolu|resolue",
      "completato|completata|fatto|fatta|chiuso|chiusa|risolto|risolta",
      "hecho|hecha|terminado|terminada|cerrado|cerrada|completado|completada|resuelto|resuelta",
      "已完成|完成|已关闭|已解决|已结束",
      "完了",
    ].join("|") +
    ")$",
);
export const isDoneWord = (option: string) => DONE_WORDS.test(plainName(option));
const DONE_CHECKBOX = /erledigt|done|fertig|abgeschlossen|termine|fait|fini|hecho|fatto|completato|完成/;

// The effective rule for "done": the configured one, otherwise a status
// property with an option like "Erledigt"/"Done", otherwise a checkbox
// called "Erledigt"/"Done".
export function doneRule(fields: Field[], settings: DoneDueSettings | undefined) {
  const configured = settings?.done && fields.find((f) => f.id === settings.done!.field);
  if (configured) return { field: configured, values: settings!.done!.values };
  const selects = fields.filter((f) => f.type === "select");
  const status = selects.find((f) => /status|stand|zustand|phase/i.test(f.name)) || selects.find((f) => f.options?.some(isDoneWord));
  const values = status?.options?.filter(isDoneWord) || [];
  if (status && values.length) return { field: status, values };
  const check = fields.find((f) => f.type === "checkbox" && DONE_CHECKBOX.test(plainName(f.name)));
  return check ? { field: check, values: ["true"] } : null;
}

// Date properties named like a due date, in two tiers: clear words first
// ("Fällig", "Due", "Échéance", "截止"), then weaker ones ("Termin", "bis",
// "Fin de validité", "Expiration"), so "Terminé le" never beats "Échéance".
const DUE_NAMES = [
  new RegExp(
    [
      "fallig|faellig|due|deadline|frist",
      "echeance|delai|date limite|a rendre",
      "scadenza|scadenze|data limite",
      "vencimiento|fecha limite|plazo",
      "截止|到期|期限",
    ].join("|"),
  ),
  /termin|bis|until|jusqu|fin de validit|expir|ablauf|valable|entro il|valido fino|hasta|有效期/,
];
// The due date by name only (undefined when no property is named so).
export function guessDueField<F extends { type: string; name: string }>(fields: F[]): F | undefined {
  const dates = fields.filter((f) => f.type === "date");
  for (const pattern of DUE_NAMES) {
    const found = dates.find((f) => pattern.test(plainName(f.name)));
    if (found) return found;
  }
  return undefined;
}
// The setting "Due date": a date property ("field"), none ("none"), or
// automatic ("auto": also when the chosen property was deleted or is no
// longer a date).
export function dueSetting(fields: Field[], settings: DoneDueSettings | undefined): { mode: "auto" } | { mode: "none" } | { mode: "field"; field: Field } {
  const due = settings?.due;
  if (due && "none" in due) return { mode: "none" };
  const field = due && "field" in due ? fields.find((f) => f.id === due.field && f.type === "date") : undefined;
  return field ? { mode: "field", field } : { mode: "auto" };
}
// The end date property a calendar or timeline view pairs with the date
// property `startId` (#834): the default view first, then calendar views,
// then the others in their order; only a date property among `fields` other
// than the start. (What it reads of a view: modules/shared/types.ts View.)
export type RangeView = { type: string; dateField?: string; endDateField?: string; default?: boolean };
export function rangeEndOf<F extends { id: string; type: string }>(views: readonly RangeView[] | undefined, startId: string, fields: readonly F[]): F | undefined {
  const rank = (v: RangeView) => (v.default ? 0 : v.type === "calendar" ? 1 : 2);
  const ids = (views || [])
    .filter((v) => (v.type === "calendar" || v.type === "timeline") && v.dateField === startId && v.endDateField && v.endDateField !== startId)
    .map((v, index) => ({ v, index }))
    .sort((a, b) => rank(a.v) - rank(b.v) || a.index - b.index)
    .flatMap(({ v }) => (v.endDateField ? [v.endDateField] : []));
  for (const id of ids) {
    const found = fields.find((f) => f.id === id && f.type === "date");
    if (found) return found;
  }
  return undefined;
}
// The date a record is due, used by "My tasks", due notifications, the
// app's widgets and the overview: the configured property, nothing when
// set to "no due date", otherwise a date property named like one, else the
// first date property. Chosen automatically and the start of a calendar or
// timeline view's range (`views`), the range's end instead (#1295): a
// record planned from Wednesday to Friday is due on Friday. `start` is
// then that start, the date of a record whose end is empty (a one-day
// item, recordDueField()).
export function dueDates(fields: Field[], settings?: DoneDueSettings, views?: readonly RangeView[]): { field: Field; start?: Field } | undefined {
  const setting = dueSetting(fields, settings);
  if (setting.mode === "none") return undefined;
  if (setting.mode === "field") return { field: setting.field };
  const found = guessDueField(fields) || fields.find((f) => f.type === "date");
  if (!found) return undefined;
  const end = rangeEndOf(views, found.id, fields);
  return end ? { field: end, start: found } : { field: found };
}
export function dueField(fields: Field[], settings?: DoneDueSettings, views?: readonly RangeView[]) {
  return dueDates(fields, settings, views)?.field;
}
// The due date as a reader sees it: none when its property is hidden from
// them, without the range's start when that one is.
export function shownDue(due: ReturnType<typeof dueDates>, shown: (f: Field) => boolean) {
  if (!due || !shown(due.field)) return undefined;
  return due.start && !shown(due.start) ? { field: due.field } : due;
}
// The property one record's due date is read from (and moved in): the due
// date, or for a range whose end is empty on the record its start.
export function recordDueField(due: ReturnType<typeof dueDates>, cells: Row["cells"]) {
  if (!due) return undefined;
  const value = cells[due.field.id];
  return due.start && (value === undefined || value === null || value === "") ? due.start : due.field;
}
// Where a new due date goes (quick capture, the app's capture), among the
// date properties `writable` the person may write: the configured property
// if writable, nothing for "no due date", otherwise the name guess or the
// first of them. A range's start stays where a new date goes (dueDates()):
// a single date makes a one-day item there, due on that day.
export function writableDueField<F extends { id: string; type: string; name: string }>(fields: Field[], settings: DoneDueSettings | undefined, writable: F[]) {
  const dates = writable.filter((f) => f.type === "date");
  const setting = dueSetting(fields, settings);
  if (setting.mode === "none") return undefined;
  if (setting.mode === "field") return dates.find((f) => f.id === setting.field.id);
  return guessDueField(dates) || dates[0];
}
export function isDone(rule: Awaited<ReturnType<typeof doneRule>>, cells: Row["cells"]) {
  if (!rule) return false;
  const value = cells[rule.field.id];
  if (rule.field.type === "checkbox") return value === true;
  const text = z.string().safeParse(value).data;
  return text !== undefined && rule.values.includes(text);
}
