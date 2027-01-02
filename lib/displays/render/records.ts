// Databases on a display (docs/specs/displays.md §5, §6): a view's records
// as a table, board, calendar, chart, number or announcements – with the
// view's filter, sorts and groups (lib/database-query.ts), without the
// properties hidden in it, those only some people may read, and private
// records (access.ts). Records are read whole only as far as they
// are shown: what groups, sorts or adds up all of them reads just those
// cells.
import { withoutButtons } from "../../record-button";
import { one, sql } from "../../db";
import { translate, localeTag } from "../../i18n";
import { queryDatabaseRows, type DatabaseQuery } from "../../database-query";
import { restrictedFieldIds, visibleFields } from "../../field-access";
import { relatedForQuery, relatedForRows } from "../../related-data";
import { calendarRange } from "../../database-calendar";
import { calendarWindow } from "../../calendar-window";
import { scheduleFields } from "../../database-timeline";
import { configuredGroups, databaseGroups, groupingField } from "../../database-groups";
import { chartPoints, chartDateField, defaultChart, type ChartConfig } from "../../database-chart";
import { numberField } from "../../cell-label";
import { cardFields } from "../../card-fields";
import { currencies } from "../../currencies";
import { doneRule, dueDates, isDone, recordDueField, settingsSchema, shownDue, type DatabaseSettings } from "../../database-settings-schema";
import { fieldUnit } from "../../field-format";
import { fileUrls } from "../../file-cells";
import { isTimed, localValue, Temporal, validDateValue, instantOf } from "../../date-values";
import { optionColor } from "../../option-colors";
import { occurrenceDates, parseRecurrence } from "../../recurrence";
import { metricSchema } from "../../dashboard-metric";
import { rowRole } from "../../row-access";
import { PLAIN_VIEW, splitViewSource } from "../../image-view";
import { filePicture } from "./picture";
import { documentBlocks } from "./documents";
import { cell, line, millis, monthText, numberText, opaqueId, paletteColor, people, recordTitle, shortDay, type CellContext } from "./format";
import type { Reader } from "./access";
import type { Field, Page, Row, View } from "../../types";
import type { Announcement, BoardBody, CalendarBody, CalendarEvent, Card, ChartPoint, PaletteColor, Span, TileData } from "../types";

export const RECORD_LIMITS = { tableRows: 20, tableColumns: 8, boardColumns: 20, boardCards: 30, cardFields: 4, events: 200, points: 40, announcements: 10, announcementBlocks: 12, announcementText: 1500 } as const;
export const ALL_RECORDS: View = { id: "all", name: "", type: "table", filters: [], sorts: [] };
const COMPUTED = new Set<Field["type"]>(["formula", "rollup", "progress"]);

// A database as the display may see it through one view.
export type Source = {
  reader: Reader;
  page: Page;
  view: View;
  views: View[];
  // Every property (the query needs them), those left out because of a read
  // rule, those a display may show, and those the view shows, in its order.
  all: Field[];
  hidden: Set<string>;
  fields: Field[];
  shown: Field[];
  settings: DatabaseSettings;
  cells: CellContext;
  related: { related: Record<string, Row[]>; relatedSchemas: Record<string, Field[]> } | null;
};
const parse = <T>(text: string | null | undefined, fallback: T): T => {
  try {
    return (JSON.parse(text || "") as T) ?? fallback;
  } catch {
    return fallback;
  }
};

export async function databaseViews(page: Page): Promise<View[] | null> {
  const raw = await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", page.id);
  return raw ? parse<View[]>(raw.views, []) : null;
}
// `view`: the id of a view of the database, or a view of its own (a linked
// database, a chart); without one every record. null when it is gone.
export async function openDatabase(reader: Reader, page: Page, view?: View | string): Promise<Source | null> {
  const raw = await one<{ fields: string; views: string; settings: string | null }>("SELECT fields,views,settings FROM databases WHERE page_id=?", page.id);
  if (!raw) return null;
  const all = parse<Field[]>(raw.fields, []),
    views = parse<View[]>(raw.views, []);
  const chosen = typeof view === "string" ? views.find((v) => v.id === view) : (view ?? ALL_RECORDS);
  if (!chosen || !all.length) return null;
  // A property only some may read is never on a display: who looks at the
  // wall is not known, and whoever edits a page chooses what it embeds.
  const hidden = await restrictedFieldIds(reader.user, all);
  const fields = withoutButtons(await visibleFields(reader.user, page, all)).filter((f) => !hidden.has(f.id));
  const settings = settingsSchema.safeParse(parse(raw.settings, {}));
  const { lang, zone, hour12 } = reader.ctx;
  const source: Source = {
    reader,
    page,
    view: chosen,
    views,
    all,
    hidden,
    fields,
    shown: viewFields(fields, chosen),
    settings: settings.success ? settings.data : {},
    cells: { lang, zone, hour12, fields, members: await reader.members(), related: {}, sprints: [] },
    related: null,
  };
  source.cells.sprints = source.settings.sprints ?? [];
  return source;
}
// The properties a view shows: its order, without its hidden ones; the
// title always comes first.
function viewFields(fields: Field[], view: View): Field[] {
  const order = new Map((view.fieldOrder || []).map((id, i) => [id, i]));
  const hidden = new Set(view.hiddenFields || []);
  const rank = (f: Field, i: number) => (i === 0 ? -1 : (order.get(f.id) ?? order.size + i));
  return fields
    .map((field, i) => ({ field, rank: rank(field, i) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ field }) => field)
    .filter((field, i) => i === 0 || !hidden.has(field.id));
}

// Records of related databases, for the names in relations and rollups:
// read once, only when a shown property needs them. `row`: for that record's
// relations alone.
async function withRelated(source: Source, fields: Field[], row?: Pick<Row, "id" | "cells">) {
  if (source.related || !fields.some((f) => f.type === "relation" || COMPUTED.has(f.type))) return;
  const { reader, page, all } = source;
  source.related = row ? await relatedForRows(reader.user, page, all, [row], { only: new Set(), named: fields }) : await relatedForQuery(reader.user, page, all);
  const { related, relatedSchemas } = source.related;
  source.cells.schemas = relatedSchemas;
  // Rollups count only what a display may bring along, too.
  for (const [pageId, rows] of Object.entries(related)) {
    if (await source.reader.source(pageId)) source.cells.related[pageId] = related[pageId] = rows.filter((row) => row.access !== "private");
    else {
      delete related[pageId];
      delete relatedSchemas[pageId];
    }
  }
}
async function records(source: Source, options: DatabaseQuery & { ids?: string[] } = {}) {
  const { ids, within, ...rest } = options;
  const conditions = [
    { sql: "access<>'private'", params: [] },
    ...(within ? [within] : []),
    ...(ids ? [{ sql: `id IN ${sql.jsonValues()}`, params: [JSON.stringify(ids)] }] : []),
  ];
  return await queryDatabaseRows(source.reader.user, source.page, source.all, ids ? ALL_RECORDS : source.view, {
    now: new Date(source.reader.ctx.now),
    hidden: source.hidden,
    ...(source.related ? { related: source.related } : {}),
    ...rest,
    within: { sql: conditions.map((c) => `(${c.sql})`).join(" AND "), params: conditions.flatMap((c) => c.params) },
  });
}
// The records with these ids, whole, by id.
async function wholeRecords(source: Source, ids: string[]) {
  return new Map(ids.length ? (await records(source, { ids })).rows.map((row) => [row.id, row]) : []);
}

// When the database last changed, for `updatedAt`.
export async function databaseChanged(page: Page) {
  const latest = await one<{ at: string | null }>("SELECT MAX(updated_at) at FROM rows WHERE page_id=?", page.id);
  return Math.max(millis(page.updated_at), millis(latest?.at));
}
// The title of a record a text names; null when it may not be named.
export async function recordName(reader: Reader, page: Page, rowId: string): Promise<string | null> {
  if (page.kind !== "database") return null;
  const row = await one<{ id: string; access: string; created_by: string | null; cells: string }>("SELECT id,access,created_by,cells FROM rows WHERE id=? AND page_id=?", rowId, page.id);
  if (!row || row.access === "private" || !(await rowRole(reader.user, page, row))) return null;
  const raw = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id);
  const fields = parse<Field[]>(raw?.fields, []),
    cells = parse<Row["cells"]>(row.cells, {});
  if (fields[0]?.type !== "relation") return recordTitle(fields, { cells }, { ...reader.ctx, members: await reader.members() });
  // Titled by a linked record, which has to be one a display may bring along.
  const source = await openDatabase(reader, page);
  if (source?.fields[0]?.id !== fields[0].id) return null;
  await withRelated(source, source.fields.slice(0, 1), { id: row.id, cells });
  return recordTitle(source.fields, { cells }, source.cells);
}

// ---- Table ----

export async function recordTable(source: Source): Promise<Extract<TileData, { type: "table" }>> {
  const columns = source.shown.slice(0, RECORD_LIMITS.tableColumns);
  await withRelated(source, columns);
  const { rows, total } = await records(source, { limit: RECORD_LIMITS.tableRows });
  return {
    type: "table",
    columns: columns.map((f) => ({ id: opaqueId("field", f.id), name: line(f.name, 80), align: ["number", "time", "progress"].includes(f.type) ? ("end" as const) : ("start" as const) })),
    rows: rows.map((row) => ({
      id: opaqueId("row", row.id),
      cells: columns.map((f, i) => (i === 0 ? { text: recordTitle(source.fields, row, source.cells) } : (cell(f, row.cells[f.id], source.cells, 120) ?? { text: "" }))),
    })),
    more: Math.max(0, total - rows.length),
  };
}

// ---- Board ----

export const boardGroup = (source: Source) => groupingField(source.fields, source.view);
export async function board(source: Source): Promise<BoardBody | null> {
  const group = boardGroup(source);
  if (!group) return null;
  const { cells, reader } = source;
  const others = source.shown.slice(1).filter((f) => f.id !== group.id);
  await withRelated(source, [...source.fields.slice(0, 1), group, ...others]);
  // Every record counts, only the shown cards are read whole.
  const { rows } = await records(source, { cells: [group.id] });
  const members = [...cells.members].map(([id, name]) => ({ id, name }));
  const columns = configuredGroups(databaseGroups(rows, group, cells.related, members, translate(cells.lang), { fields: source.fields, schemas: cells.schemas }), { ...source.view, type: "board" })
    .filter((g) => g.key !== "empty" || g.rows.length)
    .slice(0, RECORD_LIMITS.boardColumns);
  const whole = await wholeRecords(source, [...new Set(columns.flatMap((g) => g.rows.slice(0, RECORD_LIMITS.boardCards).map((row) => row.id)))]);

  const done = doneRule(source.fields, source.settings);
  const due = shownDue(dueDates(source.fields, source.settings, source.views), (f) => others.some((x) => x.id === f.id));
  const today = Temporal.Instant.fromEpochMilliseconds(reader.ctx.now).toZonedDateTimeISO(cells.zone).toPlainDate().toString();
  const persons = others.filter((f) => f.type === "person");
  const rest = others.filter((f) => f.type !== "person" && f.type !== "files" && f.id !== due?.field.id && f.id !== due?.start?.id);
  const card = (row: Row): Card => {
    const dueField = recordDueField(due, row.cells);
    const dueValue = dueField ? row.cells[dueField.id] : null;
    const day = validDateValue(dueValue) ? localValue(dueValue, cells.zone).slice(0, 10) : "";
    const names = [...new Set(persons.flatMap((f) => people(row.cells[f.id], cells.members)))].slice(0, 5);
    const fields = cardFields(rest, row.cells)
      .flatMap((f) => {
        const value = f.type === "checkbox" && row.cells[f.id] !== true ? null : cell(f, row.cells[f.id], cells, 80);
        return value ? [{ name: line(f.name, 80), text: value.text, ...(value.color ? { color: value.color } : {}) }] : [];
      })
      .slice(0, RECORD_LIMITS.cardFields);
    return {
      id: opaqueId("row", row.id),
      title: recordTitle(source.fields, row, cells),
      ...(day ? { due: day } : {}),
      ...(day && day < today && !isDone(done, row.cells) ? { overdue: true as const } : {}),
      ...(names.length ? { people: names } : {}),
      ...(fields.length ? { fields } : {}),
    };
  };
  return {
    columns: columns.map((g) => ({
      id: opaqueId("group", g.key),
      name: groupName(group, g, cells),
      color: (["select", "multiselect"].includes(group.type) && paletteColor(optionColor(group, String(g.value)))) || null,
      count: g.rows.length,
      cards: g.rows.slice(0, RECORD_LIMITS.boardCards).flatMap((row) => (whole.has(row.id) ? [card(whole.get(row.id)!)] : [])),
    })),
  };
}
function groupName(field: Field, group: { value: unknown; label: string }, c: CellContext) {
  if (group.value === null || !["date", "created_at", "updated_at", "number", "formula", "rollup", "progress"].includes(field.type)) return line(group.label, 80);
  return cell(field, group.value, c, 80)?.text ?? line(group.label, 80);
}

// ---- Calendar ----

export const CALENDAR_DAYS = 7;
export const calendarPlace = (source: Source) => {
  const { start, invalidEnd } = scheduleFields(source.fields, source.view);
  return start && !invalidEnd ? start : null;
};
// Today and the following days. Repeating entries only as often as they
// fall into them.
export async function calendar(source: Source, days = CALENDAR_DAYS): Promise<CalendarBody | null> {
  const { cells, reader, fields } = source;
  if (!calendarPlace(source)) return null;
  await withRelated(source, fields.slice(0, 1));
  const zone = cells.zone;
  const zoned = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone);
  const shift = (day: string, by: number) => Temporal.PlainDate.from(day).add({ days: by }).toString();
  const between = (a: string, b: string) => Temporal.PlainDate.from(a).until(b, { largestUnit: "days" }).days;
  const from = zoned(reader.ctx.now).toPlainDate().toString(),
    last = shift(from, days - 1);
  const place = scheduleFields(fields, source.view);
  const { rows } = await records(source, { within: calendarWindow(fields, source.view, { first: from, last }), computed: place.computed });
  const colored = source.shown.find((f) => f.type === "select" && f.options?.length);
  const placeField = source.view.eventText?.location ? source.shown.find((f) => f.id === source.view.eventText!.location && ["text", "url"].includes(f.type)) : undefined;
  const events: CalendarEvent[] = [];
  for (const row of rows) {
    const range = calendarRange(row, fields, source.view, zone);
    if (!range) continue;
    const day = range.timed ? zoned(range.startMs).toPlainDate().toString() : range.start;
    // An entry until midnight ends on the day before.
    const endDay = range.timed ? zoned(Math.max(range.startMs, range.endMs - 1)).toPlainDate().toString() : range.end;
    const length = between(day, endDay);
    const rule = parseRecurrence(row.recurrence);
    const starts = [day, ...(rule ? occurrenceDates(day, rule, shift(from, -length), last, days + length + 1).filter((d) => d !== day) : [])].filter((d) => d <= last && shift(d, length) >= from);
    if (!starts.length) continue;
    const title = recordTitle(fields, row, cells);
    const color = colored ? (paletteColor(optionColor(colored, String(row.cells[colored.id] ?? ""))) ?? null) : null;
    const location = placeField ? cell(placeField, row.cells[placeField.id], cells)?.text : undefined;
    for (const first of starts) {
      const start = range.timed ? zoned(range.startMs).add({ days: between(day, first) }).epochMilliseconds : null;
      events.push({
        id: opaqueId("event", row.id, first),
        day: first,
        endDay: shift(first, length),
        start,
        end: start === null ? null : start + (range.endMs - range.startMs),
        title,
        color,
        ...(location ? { location } : {}),
      });
    }
  }
  // All-day entries first, then by time.
  events.sort((a, b) => a.day.localeCompare(b.day) || (a.start ?? 0) - (b.start ?? 0) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return { from, days, events: events.slice(0, RECORD_LIMITS.events) };
}

// ---- Numbers and charts ----

const numeric = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
};
type Aggregate = "count" | "sum" | "average" | "min" | "max";
export async function metric(source: Source, aggregate: Aggregate, fieldId: string) {
  if (aggregate === "count") {
    const { total } = await records(source, { countOnly: true });
    return { value: total, text: numberText(total, undefined, source.cells) };
  }
  // Only a property the person may read (lib/dashboard-metric.ts).
  const field = source.fields.find((f) => f.id === fieldId);
  if (!field) return null;
  await withRelated(source, [field]);
  const { rows } = await records(source, { cells: [field.id], computeOnly: [field.id] });
  const numbers = rows.flatMap((row) => numeric(row.cells[field.id]) ?? []);
  if (!numbers.length) return { value: null, text: "–" };
  const sum = () => numbers.reduce((a, b) => a + b, 0);
  const value =
    aggregate === "sum" ? sum() : aggregate === "average" ? sum() / numbers.length : numbers.reduce((a, b) => (aggregate === "min" ? Math.min(a, b) : Math.max(a, b)));
  return { value, text: numberText(value, numberField(field, source.cells), source.cells) };
}
// A number inside a document (lib/metric-node.ts): "Offers: 12".
export async function metricText(reader: Reader, raw: string): Promise<Span[] | null> {
  const query = metricSchema.safeParse(parse(raw, null));
  if (!query.success) return null;
  const page = await reader.source(query.data.source);
  if (page?.kind !== "database") return null;
  const source = (await openDatabase(reader, page, query.data.view || undefined)) ?? (await openDatabase(reader, page));
  const result = source && (await metric(source, query.data.aggregate, query.data.field));
  if (!result) return null;
  return [{ text: `${line(source.view.name || page.title) || translate(reader.ctx.lang)("Kennzahl", "Metric")}: ` }, { text: result.text, bold: true }];
}

const SERIES: PaletteColor[] = ["blue", "green", "orange", "purple", "pink", "yellow", "red", "brown"];
export async function chart(source: Source, config: Partial<ChartConfig> & { kind: ChartConfig["kind"] }): Promise<Extract<TileData, { type: "chart" }> | null> {
  const { fields, cells } = source;
  const t = translate(cells.lang);
  if (config.kind === "flow") return null;
  const readable = (id?: string) => (id && fields.some((f) => f.id === id) ? id : undefined);
  const base = defaultChart(fields);
  const aggregate = config.aggregate ?? "count";
  // Only properties the person may read; of several series the main one.
  const chosen: ChartConfig = {
    ...base,
    ...config,
    aggregate,
    xField: readable(config.xField) ?? base.xField,
    yField: aggregate === "count" ? undefined : readable(config.yField),
    seriesField: undefined,
    measures: undefined,
  };
  if (aggregate !== "count" && !chosen.yField) return null;
  const x = fields.find((f) => f.id === chosen.xField),
    y = fields.find((f) => f.id === chosen.yField);
  const read = [x, y].filter((f): f is Field => !!f);
  await withRelated(source, read);
  const { rows } = await records(source, { cells: read.map((f) => f.id), computeOnly: read.map((f) => f.id) });
  const members = [...cells.members].map(([id, name]) => ({ id, name }));
  const all = chartPoints(rows, fields, chosen, cells.related, members, t, { schemas: cells.schemas, sprints: cells.sprints }).filter((p): p is typeof p & { value: number } => p.value !== null);
  const label = (point: (typeof all)[number]) => {
    if (!x) return t("Alle Einträge", "All records");
    if (point.key === "empty") return t("Ohne Wert", "No value");
    const value = JSON.parse(point.key) as unknown;
    if (chartDateField(x) && typeof value === "string")
      return chosen.dateBucket === "year" ? value : chosen.dateBucket === "month" ? monthText(value, cells) : chosen.dateBucket === "week" ? t(`Woche ab ${shortDay(value, cells)}`, `Week of ${shortDay(value, cells)}`) : shortDay(value, cells);
    if (x.type === "checkbox") return value ? t("Abgehakt", "Checked") : t("Nicht abgehakt", "Not checked");
    if (["person", "created_by", "updated_by"].includes(x.type)) return cells.members.get(String(value)) ?? t("Unbekannte Person", "Unknown person");
    return cell(x, x.type === "relation" || x.type === "multiselect" ? [value] : value, cells, 60)?.text ?? line(point.label, 60);
  };
  const point = (name: string, value: number, color: PaletteColor | null): ChartPoint => ({ label: line(name, 60), value, text: numberText(value, y && numberField(y, cells), cells), color });
  const optionOf = (p: (typeof all)[number]) => (x && ["select", "multiselect"].includes(x.type) && p.key !== "empty" ? paletteColor(optionColor(x, String(JSON.parse(p.key)))) : undefined);
  const colorOf = (p: (typeof all)[number], index: number): PaletteColor | null =>
    p.key === "empty" ? "gray" : (optionOf(p) ?? (chosen.kind === "donut" ? SERIES[index % SERIES.length] : null));
  const max = RECORD_LIMITS.points;
  let points: ChartPoint[];
  if (all.length <= max) points = all.map((p, i) => point(label(p), p.value, colorOf(p, i)));
  // Along the time the latest ones; what lies before is no point of it.
  else if (chartDateField(x)) points = (chosen.order.endsWith("desc") ? all.slice(0, max) : all.slice(-max)).map((p, i) => point(label(p), p.value, colorOf(p, i)));
  else {
    // The largest, in their order; counts and sums of the rest add up.
    const adds = aggregate === "count" || aggregate === "sum";
    const kept = new Set([...all].sort((a, b) => b.value - a.value).slice(0, adds ? max - 1 : max));
    points = all.filter((p) => kept.has(p)).map((p, i) => point(label(p), p.value, colorOf(p, i)));
    if (adds) points.push(point(t("Weitere", "Other"), all.reduce((sum, p) => (kept.has(p) ? sum : sum + p.value), 0), "gray"));
  }
  return { type: "chart", kind: chosen.kind as "bar", unit: unitOf(y, cells), points };
}
function unitOf(field: Field | undefined, c: CellContext) {
  if (!field) return "";
  const currency = currencies[field.format as keyof typeof currencies];
  if (currency) return new Intl.NumberFormat(localeTag(c.lang), { style: "currency", currency: currency[1] }).formatToParts(0).find((part) => part.type === "currency")?.value ?? "";
  return field.format === "percent" ? "%" : fieldUnit(field);
}

// ---- Announcements ----

// The newest records of a view as notices: by the view's date property
// (else its first visible one), a record without a date by when it was
// created. The text is the record's page, else its first text property.
const CREATED = "display:created";
export async function announcements(source: Source): Promise<{ items: Announcement[] }> {
  const { reader, cells, page, shown, fields } = source;
  await withRelated(source, fields.slice(0, 1));
  const dateField = fields.find((f) => f.id === source.view.dateField && f.type === "date") ?? shown.find((f) => f.type === "date");
  const created: Field = { id: CREATED, name: "", type: "created_at" };
  const at = (row: Row) => {
    const value = dateField ? row.cells[dateField.id] : null;
    if (validDateValue(value)) {
      try {
        return isTimed(value) ? instantOf(value, cells.zone).epochMilliseconds : Temporal.PlainDate.from(value.slice(0, 10)).toZonedDateTime(cells.zone).epochMilliseconds;
      } catch {}
    }
    return millis(row.cells[CREATED] ?? row.created_at);
  };
  const { rows } = await records({ ...source, all: [...source.all, created] }, { cells: [...(dateField ? [dateField.id] : []), CREATED] });
  // Days first: the exact moment only of those that may be among the newest
  // (within a day, whatever the time zone).
  const days = rows
    .map((row) => {
      const value = dateField ? row.cells[dateField.id] : null;
      return { row, day: String(typeof value === "string" && value ? value : row.cells[CREATED]).slice(0, 10) };
    })
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const last = days[RECORD_LIMITS.announcements - 1]?.day ?? "";
  const from = validDateValue(last) ? Temporal.PlainDate.from(last).subtract({ days: 2 }).toString() : "";
  const newest = days
    .filter(({ day }) => day >= from)
    .map(({ row }) => ({ id: row.id, at: at(row) }))
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
    .slice(0, RECORD_LIMITS.announcements);
  const whole = await wholeRecords(source, newest.map((n) => n.id));
  const textField = shown.slice(1).find((f) => f.type === "text");
  const personField = shown.find((f) => f.type === "person" || f.type === "created_by");
  const items: Announcement[] = [];
  for (const { id, at } of newest) {
    const row = whole.get(id);
    if (!row) continue;
    const stored = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", row.id))?.html ?? row.content ?? "";
    const source = { pageId: page.id, rowId: row.id };
    let blocks = stored.trimStart().startsWith("<") ? await documentBlocks(stored, reader, { source, maxBlocks: RECORD_LIMITS.announcementBlocks, maxText: RECORD_LIMITS.announcementText }) : [];
    if (!blocks.length) {
      const text = stored.trim() || (textField ? (cell(textField, row.cells[textField.id], cells, RECORD_LIMITS.announcementText)?.text ?? "") : "");
      if (text) blocks = [{ type: "paragraph", spans: [{ text: line(text, RECORD_LIMITS.announcementText) }] }];
    }
    // The first picture leads: the record's cover, one in its text, a file.
    let imageUrl = (await uploaded(reader, String(row.cover || ""), page.id))?.imageUrl;
    if (!imageUrl) {
      const first = blocks.findIndex((block) => block.type === "image");
      if (first >= 0) imageUrl = (blocks.splice(first, 1)[0] as { imageUrl: string }).imageUrl;
    }
    if (!imageUrl)
      for (const url of shown.filter((f) => f.type === "files").flatMap((f) => fileUrls(row.cells[f.id])).slice(0, 5))
        if ((imageUrl = (await uploaded(reader, url, page.id))?.imageUrl)) break;
    const author = (personField && people(personField.type === "person" ? row.cells[personField.id] : row.created_by, cells.members)[0]) || cells.members.get(row.created_by);
    items.push({ id: opaqueId("row", row.id), title: recordTitle(fields, row, cells), blocks, ...(imageUrl ? { imageUrl } : {}), ...(author ? { author } : {}), at });
  }
  return { items };
}
async function uploaded(reader: Reader, address: string, source: string) {
  if (!address.startsWith("/api/files/")) return null;
  const { src, view } = splitViewSource(address);
  return await filePicture(reader, src, view ?? PLAIN_VIEW, source);
}
