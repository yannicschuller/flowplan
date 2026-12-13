// Time reports over the entries of time properties (modules/timetracking/time-tracking.ts):
// one database or a whole workspace, filtered by period, person, database,
// project (the records a time-tracked record relates to), billing status
// and billable flag, grouped by person, project, record, database, day or
// week, with totals, CSV export and billing.
//
// Who sees what: everyone sees their own entries; entries of others only on
// records they may read, and only when the time property is readable for
// them (field permissions). The billing status (open, billed, not
// billable) is changed by people who may edit the record and its time
// property. Hourly rates per person or per project belong to the workspace:
// its owners set them, members with edit rights see the amounts.
import { z } from "zod";
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql, type SQL } from "drizzle-orm";
import { audit, one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { timeBillingTable } from "./db-schema/time-billing";
import { timeEntriesTable } from "@/modules/platform/db-schema/time-entries";
import { timeRatesTable } from "@/modules/platform/db-schema/time-rates";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { memberRole, isGuest, pageRole, requireMember, requirePage } from "@/modules/workspaces/permissions";
import { hiddenRowIds, rowRoleResolver } from "@/modules/record-access/row-access";
import { journalLocked, requireUnlocked } from "@/modules/page-locks/page-locks";
import { hiddenFieldsFor, readOnlyFieldIds } from "@/modules/record-access/field-access";
import { cellText, CSV_FORMULA } from "@/modules/shared/cell-text";
import { localDay, monday } from "./report-calendar";
import { entrySeconds, hours } from "@/modules/shared/durations";
import type { Field, Identity, Page, Role, Row } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";

export const billingStates = ["open", "billed", "unbillable"] as const;
export type BillingState = (typeof billingStates)[number];
export const reportGroups = ["person", "project", "record", "database", "day", "week"] as const;
export type ReportGroup = (typeof reportGroups)[number];
export const reportPeriods = ["this-week", "this-month", "last-month", "custom"] as const;
export type ReportPeriod = (typeof reportPeriods)[number];

const DAY = 86_400_000;
const LIST_LIMIT = 1000;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const reportFilterSchema = z.object({
  workspace: z.uuid().optional(),
  page: z.uuid().optional(),
  period: z.enum(reportPeriods).default("this-month"),
  from: day.optional(),
  to: day.optional(),
  person: z.uuid().optional(),
  database: z.uuid().optional(),
  // A related record's ID, or "none" for entries without a project.
  project: z.string().max(100).optional(),
  status: z.enum(billingStates).optional(),
  billable: z.enum(["yes", "no"]).optional(),
  group: z.enum(reportGroups).default("person"),
});

const rank = { viewer: 1, editor: 2, owner: 3 } satisfies Record<Role, number>;
const midnight = (text: string) => new Date(`${text}T00:00:00`).getTime();

// The days of a period (server time zone, weeks from Monday); `end` is
// exclusive.
export function periodRange(period: ReportPeriod, from?: string, to?: string, now = Date.now()) {
  let start: Date, end: Date;
  if (period === "this-week") {
    start = monday(now);
    end = new Date(start);
    end.setDate(end.getDate() + 7);
  } else if (period === "this-month" || period === "last-month") {
    const d = new Date(now);
    start = new Date(d.getFullYear(), d.getMonth() - (period === "last-month" ? 1 : 0), 1);
    end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
  } else {
    if (!from || !to) throw new HttpError(400, "Bitte Start- und Enddatum angeben.");
    if (from > to) throw new HttpError(400, "Das Startdatum liegt nach dem Enddatum.");
    start = new Date(midnight(from));
    end = new Date(midnight(to));
    end.setDate(end.getDate() + 1);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) throw new HttpError(400, "Ungültiges Datum.");
    if (end.getTime() - start.getTime() > 3 * 366 * DAY) throw new HttpError(400, "Der Zeitraum darf höchstens drei Jahre umfassen.");
  }
  const last = new Date(end);
  last.setDate(last.getDate() - 1);
  return { from: localDay(start), to: localDay(last), start: start.getTime(), end: end.getTime() };
}

type RawEntry = {
  id: string;
  page_id: string;
  row_id: string;
  field_id: string;
  user_id: string;
  start: number;
  end: number | null;
  note: string;
  billing: BillingState;
  billed_at: number | null;
  name: string | null;
  page_title: string;
  workspace_id: string | null;
  cells: string | null;
  access: string | null;
  created_by: string | null;
};
// An entry with its record, person and database (rawEntries().where(…)).
const rawEntries = () =>
  orm
    .select({
      id: timeEntriesTable.id,
      page_id: timeEntriesTable.page_id,
      row_id: timeEntriesTable.row_id,
      field_id: timeEntriesTable.field_id,
      user_id: timeEntriesTable.user_id,
      start: timeEntriesTable.start,
      end: timeEntriesTable.end,
      note: timeEntriesTable.note,
      billing: sql<BillingState>`${timeEntriesTable.billing}`,
      billed_at: timeEntriesTable.billed_at,
      name: usersTable.name,
      page_title: pagesTable.title,
      workspace_id: pagesTable.workspace_id,
      cells: rowsTable.cells,
      access: rowsTable.access,
      created_by: rowsTable.created_by,
    })
    .from(timeEntriesTable)
    .innerJoin(pagesTable, eq(pagesTable.id, timeEntriesTable.page_id))
    .leftJoin(rowsTable, eq(rowsTable.id, timeEntriesTable.row_id))
    .leftJoin(usersTable, eq(usersTable.id, timeEntriesTable.user_id));
export type ReportEntry = {
  id: string;
  pageId: string;
  database: string;
  rowId: string;
  title: string;
  // The record is not readable (own entries on a record hidden since).
  restricted: boolean;
  userId: string;
  person: string;
  projects: { id: string; title: string }[];
  start: number;
  end: number | null;
  seconds: number;
  note: string;
  billing: BillingState;
  rate: number | null;
  amount: number | null;
  editable: boolean;
};

// The property that names an entry's project: the first relation of the
// database that is not the parent of subtasks.
export const projectFieldOf = (fields: Field[]) => fields.find((f) => f.type === "relation" && !f.parent && f.relationPage);

type PageContext = {
  page: Page;
  role: Role | null;
  fields: Field[];
  hiddenRows: Set<string>;
  hiddenFields: Set<string>;
  readOnly: Set<string>;
  rowRole: (row: { id: string; access?: string; created_by?: string | null }) => Role | null;
  project?: Field;
};

function contexts(user: Identity) {
  const cache = new Map<string, PageContext | null>();
  return async (pageId: string): Promise<PageContext | null> => {
    if (cache.has(pageId)) return cache.get(pageId)!;
    // Raw: read as a Page for pageRole().
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
    let context: PageContext | null = null;
    if (page) {
      const [db] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
      const fields: Field[] = JSON.parse(db?.fields || "[]");
      // Below a journal behind a PIN not entered: like a page without access
      // (one's own entries stay, without the record).
      const role = (await journalLocked(user, page)) ? null : (await pageRole(user, page));
      context = {
        page,
        role,
        fields,
        hiddenRows: role ? (await hiddenRowIds(user, page)) : new Set(),
        hiddenFields: role ? (await hiddenFieldsFor(user, page, fields, role)) : new Set(),
        readOnly: role ? new Set(await readOnlyFieldIds(user, page, fields)) : new Set(),
        rowRole: role ? (await rowRoleResolver(user, page, role)) : () => null,
        project: projectFieldOf(fields),
      };
    }
    cache.set(pageId, context);
    return context;
  };
}

// Titles of related records, only where the reader may see them.
function projectTitles(user: Identity) {
  const pages = contexts(user);
  const cache = new Map<string, { id: string; title: string } | null>();
  return async (rowId: string) => {
    if (cache.has(rowId)) return cache.get(rowId)!;
    const [row] = await orm.select({ id: rowsTable.id, page_id: rowsTable.page_id, cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1);
    // A record without a database has no context (no page has the id NULL).
    const context = row?.page_id != null ? (await pages(row.page_id)) : null;
    const result =
      row && context?.role && !context.hiddenRows.has(row.id)
        ? { id: row.id, title: cellText(JSON.parse(row.cells)[context.fields[0]?.id || "title"]) || ct("Ohne Titel", "Untitled") }
        : null;
    cache.set(rowId, result);
    return result;
  };
}

async function rates(workspaceId: string) {
  const rows = await orm
    .select({ kind: timeRatesTable.kind, target_id: timeRatesTable.target_id, rate: timeRatesTable.rate })
    .from(timeRatesTable)
    .where(eq(timeRatesTable.workspace_id, workspaceId));
  return {
    person: new Map(rows.filter((r) => r.kind === "person").map((r) => [r.target_id, r.rate])),
    project: new Map(rows.filter((r) => r.kind === "project").map((r) => [r.target_id, r.rate])),
  };
}
export const currencyOf = async (workspaceId: string) =>
  (await orm.select({ currency: timeBillingTable.currency }).from(timeBillingTable).where(eq(timeBillingTable.workspace_id, workspaceId)).limit(1))[0]?.currency || "EUR";
const seeAmounts = async (user: Identity, workspaceId: string) => {
  const role = await memberRole(user, workspaceId);
  return !!role && rank[role] >= rank.editor && !(await isGuest(user, workspaceId));
};

// The workspace (and database) a report is about; refuses without access.
async function scopeOf(user: Identity, filter: z.infer<typeof reportFilterSchema>) {
  if (filter.page) {
    const page = await requirePage(user, filter.page);
    if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
    await requireUnlocked(user, page);
    return { workspaceId: page.workspace_id, pageId: page.id };
  }
  if (!filter.workspace) throw new HttpError(400, "Arbeitsbereich oder Datenbank fehlt.");
  await requireMember(user, filter.workspace);
  return { workspaceId: filter.workspace, pageId: null };
}

// Every entry of the report a person may see, newest first.
async function reportEntries(user: Identity, filter: z.infer<typeof reportFilterSchema>, now = Date.now()) {
  const scope = await scopeOf(user, filter);
  const range = periodRange(filter.period, filter.from, filter.to, now);
  const where: SQL[] = [
    eq(pagesTable.workspace_id, scope.workspaceId),
    isNull(pagesTable.deleted_at),
    gte(timeEntriesTable.start, range.start),
    lt(timeEntriesTable.start, range.end),
  ];
  const pageFilter = scope.pageId || filter.database;
  if (scope.pageId && filter.database && filter.database !== scope.pageId) return { scope, range, entries: [] };
  if (pageFilter) where.push(eq(timeEntriesTable.page_id, pageFilter));
  if (filter.person) where.push(eq(timeEntriesTable.user_id, filter.person));
  if (filter.status) where.push(eq(timeEntriesTable.billing, filter.status));
  if (filter.billable) where.push(filter.billable === "yes" ? ne(timeEntriesTable.billing, "unbillable") : eq(timeEntriesTable.billing, "unbillable"));
  const raw = await rawEntries()
    .where(and(...where))
    .orderBy(desc(timeEntriesTable.start));
  return { scope, range, entries: await evaluate(user, scope.workspaceId, raw, now, filter.project) };
}

// Raw entries → what this person sees of them (or nothing).
async function evaluate(user: Identity, workspaceId: string, raw: RawEntry[], now: number, project?: string) {
  const pages = contexts(user);
  const titles = projectTitles(user);
  const rate = await rates(workspaceId);
  const amounts = await seeAmounts(user, workspaceId);
  const result: ReportEntry[] = [];
  for (const e of raw) {
    const context = await pages(e.page_id);
    if (!context) continue;
    const mine = e.user_id === user.id;
    const readable = !!context.role && !context.hiddenRows.has(e.row_id) && !!e.cells;
    const timeVisible = !!context.role && !context.hiddenFields.has(e.field_id);
    if (!mine && !(readable && timeVisible)) continue;
    const cells: Row["cells"] = readable ? JSON.parse(e.cells!) : {};
    const projectField = context.project && !context.hiddenFields.has(context.project.id) ? context.project : undefined;
    const related = projectField && cells[projectField.id];
    const ids = Array.isArray(related) ? related.filter((v): v is string => z.util.getParsedType(v) === "string") : [];
    const projects = (await mapAsync(ids, titles)).filter((p): p is { id: string; title: string } => !!p);
    if (project && (project === "none" ? projects.length : !projects.some((p) => p.id === project))) continue;
    const seconds = entrySeconds(e.start, e.end, now);
    const hourly = (projects.length ? rate.project.get(projects[0].id) : undefined) ?? rate.person.get(e.user_id) ?? null;
    const rowRole = readable ? context.rowRole({ id: e.row_id, access: e.access || undefined, created_by: e.created_by }) : null;
    result.push({
      id: e.id,
      pageId: e.page_id,
      database: context.role ? e.page_title : "",
      rowId: e.row_id,
      title: readable ? cellText(cells[context.fields[0]?.id || "title"]) || ct("Ohne Titel", "Untitled") : "",
      restricted: !readable,
      userId: e.user_id,
      person: e.name || "?",
      projects,
      start: e.start,
      end: e.end,
      seconds,
      note: readable || mine ? e.note : "",
      billing: billingStates.includes(e.billing) ? e.billing : "open",
      rate: amounts ? hourly : null,
      amount: amounts && hourly !== null ? Math.round(hours(seconds) * hourly * 100) / 100 : null,
      editable:
        e.end !== null &&
        user.apiScope !== "read" &&
        !!rowRole &&
        rank[rowRole] >= rank.editor &&
        timeVisible &&
        !context.readOnly.has(e.field_id),
    });
  }
  return result;
}

function groupKey(e: ReportEntry, group: ReportGroup) {
  if (group === "person") return { key: e.userId, label: e.person };
  if (group === "project")
    return e.projects.length ? { key: e.projects[0].id, label: e.projects[0].title } : { key: "none", label: ct("Ohne Projekt", "No project") };
  if (group === "record") return { key: e.rowId, label: e.restricted ? ct("Eintrag ohne Zugriff", "Record without access") : e.title };
  if (group === "database") return { key: e.pageId, label: e.database || ct("Datenbank ohne Zugriff", "Database without access") };
  const day = localDay(group === "day" ? new Date(e.start) : monday(e.start));
  return { key: day, label: day };
}

export async function timeReportData(user: Identity, input: Parameters<typeof reportFilterSchema.parse>[0], now = Date.now()) {
  const filter = reportFilterSchema.parse(input);
  const { scope, range, entries } = await reportEntries(user, filter, now);
  const amounts = await seeAmounts(user, scope.workspaceId);
  const groups = new Map<string, { key: string; label: string; seconds: number; amount: number | null; entries: number }>();
  const byStatus = { open: 0, billed: 0, unbillable: 0 } satisfies Record<BillingState, number>;
  let seconds = 0,
    amount = 0;
  const people = new Map<string, string>(),
    databases = new Map<string, string>(),
    projects = new Map<string, string>();
  for (const e of entries) {
    const { key, label } = groupKey(e, filter.group);
    const g = groups.get(key) || { key, label, seconds: 0, amount: amounts ? 0 : null, entries: 0 };
    g.seconds += e.seconds;
    g.entries++;
    if (g.amount !== null && e.amount !== null) g.amount = Math.round((g.amount + e.amount) * 100) / 100;
    groups.set(key, g);
    byStatus[e.billing] += e.seconds;
    seconds += e.seconds;
    if (e.amount !== null) amount += e.amount;
    people.set(e.userId, e.person);
    if (e.database) databases.set(e.pageId, e.database);
    for (const p of e.projects) projects.set(p.id, p.title);
  }
  const chronological = filter.group === "day" || filter.group === "week";
  return {
    workspaceId: scope.workspaceId,
    pageId: scope.pageId,
    from: range.from,
    to: range.to,
    group: filter.group,
    total: { seconds, amount: amounts ? Math.round(amount * 100) / 100 : null, entries: entries.length },
    byStatus,
    groups: [...groups.values()].sort((a, b) => (chronological ? a.key.localeCompare(b.key) : b.seconds - a.seconds)),
    entries: entries.slice(0, LIST_LIMIT),
    truncated: entries.length > LIST_LIMIT,
    options: {
      people: [...people].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      databases: [...databases].map(([id, title]) => ({ id, title })).sort((a, b) => a.title.localeCompare(b.title)),
      projects: [...projects].map(([id, title]) => ({ id, title })).sort((a, b) => a.title.localeCompare(b.title)),
    },
    currency: await currencyOf(scope.workspaceId),
    showAmounts: amounts,
    canEditRates: (await memberRole(user, scope.workspaceId)) === "owner" && user.apiScope !== "read",
    rates: amounts ? (await listRates(scope.workspaceId)) : [],
  };
}
export type TimeReportData = Awaited<ReturnType<typeof timeReportData>>;

/* ---------- Export ---------- */

// CSV of every entry of the report. "excel": semicolons, decimal commas and
// a byte order mark, as German Excel opens it with a double click.
export async function timeReportCsv(user: Identity, input: Parameters<typeof reportFilterSchema.parse>[0], variant: "csv" | "excel" = "csv", now = Date.now()) {
  const filter = reportFilterSchema.parse(input);
  const { scope, range, entries } = await reportEntries(user, filter, now);
  const amounts = await seeAmounts(user, scope.workspaceId);
  const sep = variant === "excel" ? ";" : ",";
  const number = (n: number | null) => (n === null ? "" : variant === "excel" ? String(n).replace(".", ",") : String(n));
  const cell = (v: string) => {
    const text = String(v ?? "");
    const safe = CSV_FORMULA.test(text) ? `'${text}` : text;
    return safe.includes(sep) || /["\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const time = (ms: number | null) => (ms === null ? "" : new Date(ms).toTimeString().slice(0, 5));
  const status = (s: BillingState) =>
    s === "billed" ? ct("abgerechnet", "billed") : s === "unbillable" ? ct("nicht abrechenbar", "not billable") : ct("offen", "open");
  const header = [
    ct("Datum", "Date"),
    ct("Person", "Person"),
    ct("Datenbank", "Database"),
    ct("Eintrag", "Record||database noun"),
    ct("Projekt", "Project"),
    ct("Notiz", "Note"),
    ct("Beginn", "Start"),
    ct("Ende", "End"),
    ct("Stunden", "Hours"),
    ct("Abrechnung", "Billing"),
    ...(amounts ? [ct("Stundensatz", "Hourly rate"), ct("Betrag", "Amount"), ct("Währung", "Currency")] : []),
  ];
  const currency = await currencyOf(scope.workspaceId);
  const lines = [...entries]
    .reverse()
    .map((e) =>
      [
        localDay(new Date(e.start)),
        e.person,
        e.database,
        e.restricted ? ct("Eintrag ohne Zugriff", "Record without access") : e.title,
        e.projects.map((p) => p.title).join(", "),
        e.note,
        time(e.start),
        time(e.end),
        number(hours(e.seconds)),
        status(e.billing),
        ...(amounts ? [number(e.rate), number(e.amount), e.amount === null ? "" : currency] : []),
      ]
        .map(cell)
        .join(sep),
    );
  const body = [header.map(cell).join(sep), ...lines].join("\r\n");
  return {
    name: `${ct("Zeiten", "Time||tracked")} ${range.from} – ${range.to}.csv`,
    body: variant === "excel" ? "﻿" + body : body,
  };
}

/* ---------- Billing and rates ---------- */

const billingSchema = z.object({
  status: z.enum(billingStates),
  // Single entries; without them, the filtered set of the report.
  ids: z.array(z.uuid()).max(5000).optional(),
  filter: reportFilterSchema.optional(),
  workspace: z.uuid().optional(),
});
export async function setBilling(user: Identity, input: Parameters<typeof billingSchema.parse>[0], now = Date.now()) {
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  const body = billingSchema.parse(input);
  let entries: ReportEntry[];
  let workspaceId: string;
  if (body.ids) {
    if (!body.workspace) throw new HttpError(400, "Arbeitsbereich fehlt.");
    workspaceId = body.workspace;
    await requireMember(user, workspaceId);
    if (!body.ids.length) return { changed: 0, skipped: 0 };
    const raw = await rawEntries().where(
      and(eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at), inArray(timeEntriesTable.id, body.ids)),
    );
    entries = await evaluate(user, workspaceId, raw, now);
  } else {
    if (!body.filter) throw new HttpError(400, "Filter oder Einträge fehlen.");
    const report = await reportEntries(user, reportFilterSchema.parse(body.filter), now);
    workspaceId = report.scope.workspaceId;
    // "Mark as billed" for a filtered set leaves entries that are not
    // billable as they are.
    entries = report.entries.filter((e) => !(body.status === "billed" && e.billing === "unbillable"));
  }
  const target = entries.filter((e) => e.billing !== body.status);
  const allowed = target.filter((e) => e.editable);
  if (!allowed.length && target.length) throw new HttpError(403, "Nur Personen mit Bearbeitungsrechten ändern den Abrechnungsstatus.");
  await transaction(async () => {
    const byPage = new Map<string, number>();
    for (const e of allowed) {
      await orm
        .update(timeEntriesTable)
        .set({ billing: body.status, billed_at: body.status === "billed" ? now : null, billed_by: body.status === "billed" ? user.id : null })
        .where(eq(timeEntriesTable.id, e.id));
      byPage.set(e.pageId, (byPage.get(e.pageId) || 0) + 1);
    }
    for (const [pageId, count] of byPage) await audit(user.id, "time.billing", pageId, JSON.stringify({ status: body.status, entries: count }));
  });
  return { changed: allowed.length, skipped: target.length - allowed.length };
}

type RateKind = "person" | "project";
export async function listRates(workspaceId: string) {
  return (
    await orm
      .select({ kind: sql<RateKind>`${timeRatesTable.kind}`, target_id: timeRatesTable.target_id, rate: timeRatesTable.rate })
      .from(timeRatesTable)
      .where(eq(timeRatesTable.workspace_id, workspaceId))
      .orderBy(asc(timeRatesTable.kind), asc(timeRatesTable.target_id))
  ).map((r) => ({ kind: r.kind, targetId: r.target_id, rate: r.rate }));
}
const rateSchema = z.object({
  workspace: z.uuid(),
  kind: z.enum(["person", "project"]),
  targetId: z.uuid(),
  // Per hour in the workspace's currency; null removes the rate.
  rate: z.number().min(0).max(1_000_000).nullable(),
});
export async function setRate(user: Identity, input: Parameters<typeof rateSchema.parse>[0]) {
  const body = rateSchema.parse(input);
  if ((await requireMember(user, body.workspace, "editor")) !== "owner")
    throw new HttpError(403, "Nur Eigentümer des Arbeitsbereichs legen Stundensätze fest.");
  if (body.kind === "person") {
    const [member] = await orm
      .select({ one: sql`1` })
      .from(membersTable)
      .where(and(eq(membersTable.workspace_id, body.workspace), eq(membersTable.user_id, body.targetId)))
      .limit(1);
    if (!member) throw new HttpError(404, "Person nicht gefunden.");
  }
  if (body.kind === "project") {
    const [record] = await orm
      .select({ one: sql`1` })
      .from(rowsTable)
      .innerJoin(pagesTable, eq(pagesTable.id, rowsTable.page_id))
      .where(and(eq(rowsTable.id, body.targetId), eq(pagesTable.workspace_id, body.workspace)))
      .limit(1);
    if (!record) throw new HttpError(404, "Eintrag nicht gefunden.");
  }
  const rate = and(eq(timeRatesTable.workspace_id, body.workspace), eq(timeRatesTable.kind, body.kind), eq(timeRatesTable.target_id, body.targetId));
  if (body.rate === null) await orm.delete(timeRatesTable).where(rate);
  else
    await orm
      .insert(timeRatesTable)
      .values({ workspace_id: body.workspace, kind: body.kind, target_id: body.targetId, rate: body.rate, updated_at: Date.now() })
      .onConflictDoUpdate({
        target: [timeRatesTable.workspace_id, timeRatesTable.kind, timeRatesTable.target_id],
        set: { rate: sql`excluded.rate`, updated_at: sql`excluded.updated_at` },
      });
  await audit(user.id, "time.rate", body.targetId, JSON.stringify({ kind: body.kind, rate: body.rate }));
  return await listRates(body.workspace);
}
const currencySchema = z.object({ workspace: z.uuid(), currency: z.string().trim().regex(/^[A-Z]{3}$/) });
export async function setCurrency(user: Identity, input: Parameters<typeof currencySchema.parse>[0]) {
  const body = currencySchema.parse(input);
  if ((await requireMember(user, body.workspace, "editor")) !== "owner")
    throw new HttpError(403, "Nur Eigentümer des Arbeitsbereichs legen Stundensätze fest.");
  await orm
    .insert(timeBillingTable)
    .values({ workspace_id: body.workspace, currency: body.currency })
    .onConflictDoUpdate({ target: timeBillingTable.workspace_id, set: { currency: sql`excluded.currency` } });
  await audit(user.id, "time.currency", body.workspace, body.currency);
  return { currency: body.currency };
}
