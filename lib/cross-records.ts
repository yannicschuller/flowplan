// Records from all databases of a workspace in one list: "everything open
// that is assigned to me, in every project". Filters can be saved as named
// views per person (shown in "My tasks").
import { recordTitle } from "./record-title";
import { optionColor, type OptionColor } from "./option-colors";
import { z } from "zod";
import { all, id, one, run, sql } from "./db";
import { HttpError } from "./auth";
import { pageRole, requireMember, requirePage } from "./permissions";
import { lockedPageIds } from "./journal-extras";
import { visibleRows } from "./row-access";
import { hiddenFieldsFor, unwritableFieldIds } from "./field-access";
import { cellText } from "./cell-text";
import { databaseSettings } from "./database-settings";
import { rangeOther } from "./due-move";
import { doneRule, dueDates, isDone, recordDueField, shownDue } from "./database-settings-schema";
import { ticketId } from "./ticket-ids";
import { priorityField, priorityRank } from "./task-order";
import { addDays, DUE_RANGES, inDueRange, ISO_DAY } from "./due-range";
import { RECORD_COLUMNS } from "./related-data";
import { chosenProperties, rawValues, resolveValues, shownProperties, tagColors, type RawValues, type TaskPropertiesOfDatabase, type TaskPropertyValue } from "./my-task-properties";
import type { Param } from "./db-driver/types";
import type { Field, Identity, Page, Row, View } from "./types";
import { parseRepeat } from "./recurrence";
import { formatTaskRepeat } from "./task-repeat";
import { recordRepeatAsTask } from "./my-task-repeat";
import { assignField } from "./my-task-assign";
import { isMultiPerson } from "./person-values";
import { dueDay } from "./task-order";

// A database's status options for My tasks' menu (#882).
export type RecordStatuses = {
  databaseId: string;
  field: string;
  options: { name: string; color: OptionColor | null }[];
  transitions?: Record<string, string[]>;
};

export const crossFilterSchema = z.object({
  mine: z.boolean().default(true),
  open: z.boolean().default(true),
  // lib/due-range.ts ("today" and "undated" since #314).
  due: z.enum(DUE_RANGES).default("any"),
  databases: z.array(z.uuid()).max(100).default([]),
  query: z.string().trim().max(200).default(""),
  // Only records that can be done – their database has a status or
  // checkbox the reader sees (lib/database-settings-schema.ts, doneRule).
  // "Meine Aufgaben" asks for this (#314): a record of a document, contact
  // or reading list database has nothing to tick off and is no task.
  tasks: z.boolean().default(false),
  // The reader's day for the date ranges; the server's (UTC) without it,
  // which is a different day for the hours around midnight elsewhere.
  today: z.string().regex(ISO_DAY).optional(),
  // The reader's time zone: the day a date with a time falls on (UTC
  // without it).
  zone: z.string().max(100).optional(),
});
export type CrossFilter = z.infer<typeof crossFilterSchema>;

const MAX = 500;

// Whether a person stands in a person property ("Assignee", "Verantwortlich"):
// one user id, or a list of them.
export const assignedTo = (people: Field[], cells: Record<string, unknown>, userId: string) =>
  people.some((f) => cells[f.id] === userId || (Array.isArray(cells[f.id]) && (cells[f.id] as unknown[]).includes(userId)));

// What the caller filters by beyond `filter` (the query block): asked before
// a record counts towards `max`, so the limit never hides one that fits.
// `assignee`, `dated` (with a due date) and `until` (due by that day) also
// spare reading the others.
export type RecordCondition = {
  page?: (page: Page) => boolean;
  record?: (record: { due: string | null; done: boolean; people: string[]; priority: number | null }) => boolean;
  assignee?: string;
  dated?: boolean;
  until?: string;
};
// `max`: at most this many records (fewer when My tasks collects them over
// several workspaces, lib/all-workspace-tasks.ts). `properties` (#820, My
// tasks): each record with the values of the properties shown for its
// database (lib/my-task-properties.ts), and per database what can be
// chosen there (`properties` of the answer).
export async function crossRecords(user: Identity, workspaceId: string, input: unknown, max = MAX, options: { properties?: boolean; listDatabases?: boolean; only?: RecordCondition } = {}) {
  await requireMember(user, workspaceId);
  const filter = crossFilterSchema.parse(input ?? {});
  const today = filter.today ?? new Date().toISOString().slice(0, 10);
  // "Mine" (My tasks, the sidebar's badge, #976): cells hold user ids, so
  // only records whose cells name the person can match – the LIKE only
  // narrows (on rows_page), assignedTo() below decides. Without
  // `listDatabases` (the badge, which needs no database picker) databases
  // without such a record are not even looked at.
  const only = options.only ?? {};
  const assignee = only.assignee ?? (filter.mine ? user.id : null);
  const like = assignee ? `%${assignee}%` : null;
  // The latest day a record of the range can be due.
  const dated = only.dated || !["any", "undated"].includes(filter.due);
  const until = only.until ?? (filter.due === "week" ? addDays(today, 7) : filter.due === "overdue" || filter.due === "today" ? today : null);
  const narrow = like && options.listDatabases === false;
  const pages = (await all<Page>(
    `SELECT * FROM pages p WHERE p.workspace_id=? AND p.kind='database' AND p.deleted_at IS NULL${
      narrow ? " AND EXISTS (SELECT 1 FROM rows r WHERE r.page_id=p.id AND r.cells LIKE ?)" : ""
    }`,
    workspaceId,
    ...(narrow ? [like] : []),
  )).filter((p) => (!filter.databases.length || filter.databases.includes(p.id)) && (!only.page || only.page(p)));
  // The people who are some task's title, read once each.
  const titled = new Map<string, string>();
  const out: {
    pageId: string;
    database: string;
    icon: string;
    rowId: string;
    key: string;
    title: string;
    rowIcon: string;
    status: string;
    // The status option's own colour (#719), as its chip in the table;
    // null for an option without one (it keeps its fixed look).
    statusColor: OptionColor | null;
    due: string | null;
    // #1028: the due date property's value when it has a time of day
    // ("2026-12-10T09:30", or an instant with its offset), else null – My
    // tasks and the start page order a day's records by it, in the
    // person's time zone (lib/task-order.ts dueMinutes).
    dueAt: string | null;
    done: boolean;
    // Whether the database knows "done" (a status or checkbox property).
    tracked: boolean;
    // #1026: the status or checkbox property that says "done" (one the
    // reader sees) and its value now, null without one – "Rückgängig" after
    // ticking a record off in My tasks puts that value back.
    doneState: { field: string; value: string | boolean } | null;
    people: string[];
    // For moving it to another day (the board of My tasks, #564): the due
    // date property it is read from and the record's version, as row.update
    // takes them. Null without a due date property the reader sees.
    dueField: string | null;
    // #1776: the other end of the range that date belongs to, with its
    // value – moved along with it. Null without one the person may write.
    dueRange: { field: string; value: string } | null;
    // #1031 (My tasks' postpone options): whether that property takes a
    // time of day ("Mit Uhrzeit" not switched off).
    dueTimes: boolean;
    version: number;
    // #882 (My tasks' menu): the person may change the record (its role,
    // the database not locked), its status property (a select, see
    // `statuses` of the answer) and its due date property.
    editable: boolean;
    statusEditable: boolean;
    dueEditable: boolean;
    // #1019 (the start page's task widget): the person may tick it off –
    // change the record and its status or checkbox.
    doneEditable: boolean;
    // #962 ("Titel bearbeiten" in My tasks): the title property (the
    // first, when it is plain text the reader sees) and whether the person
    // may write it.
    titleField: string | null;
    titleEditable: boolean;
    // #978 ("Wiederholen …" in My tasks): the record's repeat rule in the
    // form of a task's (lib/task-repeat.ts, "weekly/1/d=1"), the date
    // property it moves on, and whether the person may set it – may change
    // the record and sees its due date property (and the rule's property).
    // A rule on a property hidden from the reader is neither sent nor
    // changed here.
    repeat?: string;
    repeatField?: string;
    repeatEditable: boolean;
    // #1089 ("Zuweisen …" in My tasks): the property it is given to someone
    // through (the first person property, when the reader sees it),
    // whether it takes several people and whether the person may write it.
    assignField: string | null;
    assignMultiple: boolean;
    assignEditable: boolean;
    // The record's priority (lib/task-order.ts, 0 the most urgent), null
    // without one; and its database's space (the query block, #808).
    priority: number | null;
    spaceId: string;
  }[] = [];
  const databases: { id: string; title: string }[] = [];
  // #882: per database with a status (a select) the options to set, in
  // order, with their colours; `transitions` of its workflow (from → the
  // statuses allowed next; a status without an entry may change freely).
  // Statuses only owners may set are left out for everyone else.
  const statuses: RecordStatuses[] = [];
  // #820: per record its raw property values, per database the choice.
  const raw = new Map<string, RawValues>();
  const propertyChoices: TaskPropertiesOfDatabase[] = [];
  const chosen = options.properties ? await chosenProperties(user.id, pages.map((p) => p.id)) : new Map<string, string[]>();
  const colorsIn = tagColors(workspaceId);
  // Databases behind a journal PIN the person has not entered stay out.
  const locked = await lockedPageIds(user, workspaceId);
  for (const page of pages) {
    try {
      await requirePage(user, page.id);
    } catch {
      continue;
    }
    if (locked.has(page.id)) continue;
    const stored = await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", page.id);
    if (!stored) continue;
    const fields = JSON.parse(stored.fields) as Field[];
    // Properties hidden from the reader (lib/field-access.ts, derived ones
    // included) count as empty: they neither show nor filter, search or
    // sort. visibleRows() drops their cells as well.
    const hidden = await hiddenFieldsFor(user, page, fields);
    const shown = (f: Field | undefined) => !!f && !hidden.has(f.id);
    // Who a record is given to, from the person properties the reader sees.
    const people = fields.filter((f) => f.type === "person" && shown(f));
    // "Mine" needs a person property; such databases are skipped then.
    if (assignee && !people.length) continue;
    // A hidden status or checkbox: "done" is unknown, the record counts as open.
    const settings = await databaseSettings(page.id);
    const found = doneRule(fields, settings);
    const rule = found && shown(found.field) ? found : null;
    // Without one the database holds no tasks (and is not offered to pick).
    if (filter.tasks && !rule) continue;
    databases.push({ id: page.id, title: page.title });
    let views: View[] = [];
    try {
      const parsed = JSON.parse(stored.views) as View[];
      if (Array.isArray(parsed)) views = parsed;
    } catch {}
    // A hidden due date: no date; "no due date" set: none either. A range's
    // end, or its start where the end is empty (#1295).
    const foundDue = dueDates(fields, settings, views);
    const due = shownDue(foundDue, shown);
    // A hidden ID property: no ticket key; a hidden title: none (shown as
    // "Untitled", like everywhere else).
    const foundId = fields.find((f) => f.type === "id");
    const idField = shown(foundId) ? foundId : undefined;
    const titleField = shown(fields[0]) ? fields[0] : undefined;
    const foundPriority = priorityField(fields);
    const priority = shown(foundPriority) ? foundPriority : undefined;
    // The properties shown for this database (#820): not the status, due
    // date, people or ID, which the row shows already.
    let choice: ReturnType<typeof shownProperties> | null = null;
    let tagColor: ((name: string) => OptionColor) | null = null;
    if (options.properties) {
      choice = shownProperties(page, fields, views, hidden, [found?.field.id, foundDue?.field.id], chosen.get(page.id));
      if (choice.full.some((f) => f.type === "multiselect" && f.tagOptions)) tagColor = await colorsIn(page.space_id);
    }
    // What the person may change (#882).
    const role = await pageRole(user, page);
    const unwritable = await unwritableFieldIds(user, page, fields);
    const statusSelect = rule && rule.field.type === "select" ? rule.field : null;
    const statusWritable = !!statusSelect && !unwritable.has(statusSelect.id);
    const dueWritable = (f: Field | undefined) => !!f && !unwritable.has(f.id);
    const doneWritable = !!rule && !unwritable.has(rule.field.id);
    const titleText = titleField && titleField.type === "text" ? titleField : undefined;
    const titleWritable = !!titleText && !unwritable.has(titleText.id);
    const assign = assignField(fields, hidden);
    const assignWritable = !!assign && !unwritable.has(assign.id);
    const writer = (rowRole: string | null | undefined) =>
      (rowRole === "editor" || rowRole === "owner") && !page.locked && user.apiScope !== "read";
    // #978: a record's rule, when its property is one the reader sees.
    const repeatOf = (r: { repeat?: unknown; role?: string | null }) => {
      const stored = parseRepeat(r.repeat);
      const seen = !stored || shown(fields.find((f) => f.id === stored.field));
      const rule = stored && seen ? recordRepeatAsTask(stored) : null;
      return {
        ...(rule ? { repeat: formatTaskRepeat(rule), repeatField: stored!.field } : {}),
        repeatEditable: writer(r.role) && !!due && seen,
      };
    };
    let listed = false;
    // As with the LIKE: what the database can tell apart is not read, the
    // conditions below decide. A day either side for the time zone; a cell
    // as JSON.stringify() writes it.
    const narrowed = narrowRecords(like, filter.open ? rule : null, dated ? due : undefined, until);
    const rows = dated && !due ? [] : (await visibleRows(
      user,
      page,
      await all<Row & { cells: string }>(`SELECT ${RECORD_COLUMNS} FROM rows WHERE page_id=?${narrowed.sql} ORDER BY position`, page.id, ...narrowed.params),
    )).map((r) => ({ ...r, cells: JSON.parse(r.cells as unknown as string) as Record<string, unknown> }));
    for (const r of rows) {
      if (assignee && !assignedTo(people, r.cells, assignee)) continue;
      const done = isDone(rule, r.cells);
      if (filter.open && done) continue;
      const dueOf = recordDueField(due, r.cells);
      const other = dueOf && rangeOther(views, dueOf, fields, due?.start);
      const otherValue = other && shown(other) && !unwritable.has(other.id) ? r.cells[other.id] : null;
      const dueValue = dueOf && typeof r.cells[dueOf.id] === "string" && r.cells[dueOf.id] ? String(r.cells[dueOf.id]) : null;
      const date = dueValue ? dueDay(dueValue, filter.zone ?? "UTC") : null;
      if (!inDueRange(date, done, filter.due, today)) continue;
      const given = [...new Set(people.flatMap((f) => {
        const v = r.cells[f.id];
        return (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && !!x);
      }))];
      const urgency = priority ? priorityRank(priority, r.cells[priority.id]) : null;
      if (only.record && !only.record({ due: date, done, people: given, priority: urgency })) continue;
      const title = titleField ? await recordTitle([titleField], r.cells, undefined, { reader: user, names: titled }) : "";
      const key = idField ? ticketId(idField, r.number) : "";
      if (filter.query && !`${title} ${key}`.toLowerCase().includes(filter.query.toLowerCase())) continue;
      const status = rule && rule.field.type === "select" ? cellText(r.cells[rule.field.id]) : "";
      if (choice?.full.length) raw.set(`${page.id}:${r.id}`, rawValues(r, choice.full, settings, (name) => tagColor?.(name) ?? null, fields));
      listed = true;
      out.push({
        pageId: page.id,
        database: page.title,
        icon: page.icon,
        rowId: r.id,
        key,
        title,
        rowIcon: r.icon || "",
        status,
        statusColor: status && rule ? (optionColor(rule.field, status) ?? null) : null,
        due: date,
        dueAt: dueValue && dueValue.includes("T") ? dueValue : null,
        done,
        tracked: !!rule,
        doneState: rule
          ? {
              field: rule.field.id,
              value: rule.field.type === "checkbox" ? r.cells[rule.field.id] === true : typeof r.cells[rule.field.id] === "string" ? String(r.cells[rule.field.id]) : "",
            }
          : null,
        people: given,
        dueField: dueOf?.id ?? null,
        dueRange: other && typeof otherValue === "string" && otherValue ? { field: other.id, value: otherValue } : null,
        dueTimes: !!dueOf && !dueOf.noTime,
        version: Number(r.version),
        editable: writer(r.role),
        statusEditable: writer(r.role) && statusWritable,
        dueEditable: writer(r.role) && dueWritable(dueOf),
        doneEditable: writer(r.role) && doneWritable,
        titleField: titleText?.id ?? null,
        titleEditable: writer(r.role) && titleWritable,
        ...repeatOf(r),
        assignField: assign?.id ?? null,
        assignMultiple: isMultiPerson(assign ?? undefined),
        assignEditable: writer(r.role) && assignWritable,
        priority: urgency,
        spaceId: page.space_id,
      });
      if (out.length >= max) break;
    }
    if (statusSelect && listed) {
      const flow = settings?.workflow?.field === statusSelect.id ? settings.workflow : undefined;
      const ownersOnly = role === "owner" ? [] : flow?.ownersOnly || [];
      statuses.push({
        databaseId: page.id,
        field: statusSelect.id,
        options: (statusSelect.options || [])
          .filter((name) => !ownersOnly.includes(name))
          .map((name) => ({ name, color: optionColor(statusSelect, name) ?? null })),
        ...(flow && Object.keys(flow.transitions).length ? { transitions: flow.transitions } : {}),
      });
    }
    if (choice && listed) {
      const { full: _full, ...rest } = choice;
      propertyChoices.push(rest);
    }
    if (out.length >= max) break;
  }
  // Dated first (soonest), then the rest by database.
  out.sort((a, b) => (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : a.database.localeCompare(b.database, "de")));
  // Names of the people shown, for their avatars.
  const ids = [...new Set(out.flatMap((r) => r.people))];
  const names = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const u of await all<{ id: string; name: string }>(`SELECT id,name FROM users WHERE id IN (${chunk.map(() => "?").join(",")})`, ...chunk))
      names.set(u.id, u.name);
  }
  // #820: people and related records of the shown properties, for all
  // records at once (names known from the avatars are reused).
  let values: Record<string, TaskPropertyValue>[] = [];
  if (options.properties) values = await resolveValues(user, workspaceId, out.map((r) => raw.get(`${r.pageId}:${r.rowId}`) || {}), names);
  return {
    records: out.map((r, i) => ({
      ...r,
      people: r.people.filter((p) => names.has(p)).map((p) => ({ id: p, name: names.get(p)! })),
      ...(options.properties ? { properties: values[i] } : {}),
    })),
    databases,
    limited: out.length >= max,
    statuses,
    ...(options.properties ? { properties: propertyChoices } : {}),
  };
}

// The upper bound a day later; none for a day the calendar does not have
// ("2026-13-45") or that nothing follows ("9999-12-31").
function dayAfter(day: string) {
  const next = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
  return next < Date.UTC(10_000, 0) ? new Date(next).toISOString().slice(0, 10) : "9999-99-99";
}
// The conditions of crossRecords() SQL can check; it may let through more.
function narrowRecords(like: string | null, open: Awaited<ReturnType<typeof doneRule>>, due: ReturnType<typeof dueDates>, until: string | null) {
  const parts: string[] = [],
    params: Param[] = [];
  const add = (part: string, ...values: Param[]) => {
    parts.push(` AND ${part}`);
    params.push(...values);
  };
  if (like) add("cells LIKE ?", like);
  // The text may also stand inside another cell (a checklist's entries have a
  // "done" of their own): the record is out only when the property says so.
  if (open)
    for (const value of open.field.type === "checkbox" ? [true] : open.values.slice(0, 50))
      add(
        `(${sql.instr("cells", "?")}=0 OR coalesce(CAST(${sql.jsonKey("cells")} AS TEXT),'') NOT IN (?,?))`,
        `${JSON.stringify(open.field.id)}:${JSON.stringify(value)}`,
        open.field.id.replace(/"/g, ""),
        // A JSON true is 1 on SQLite and "true" on PostgreSQL.
        ...(value === true ? ["1", "true"] : [String(value), String(value)]),
      );
  if (due) {
    const dates = [due.field, ...(due.start ? [due.start] : [])].map((f) => f.id.replace(/"/g, ""));
    add(`(${dates.map(() => `substr(${sql.jsonKey("cells")},1,10) BETWEEN '0' AND ?`).join(" OR ")})`, ...dates.flatMap((id) => [id, until ? dayAfter(until) : "9999-99-99"]));
  }
  return { sql: parts.join(""), params };
}

/* ---------- Saved views ---------- */

export async function recordViews(user: Identity, workspaceId: string) {
  return (await all<{ id: string; name: string; config: string }>(
    "SELECT id,name,config FROM record_views WHERE user_id=? AND workspace_id=? ORDER BY created_at",
    user.id,
    workspaceId,
  )).map((v) => ({ id: v.id, name: v.name, filter: crossFilterSchema.parse(JSON.parse(v.config)) }));
}
export async function saveRecordView(user: Identity, input: unknown) {
  const b = z.object({ workspaceId: z.uuid(), name: z.string().trim().min(1).max(80), filter: crossFilterSchema }).parse(input);
  await requireMember(user, b.workspaceId);
  // A view keeps what the person chose; the day it was saved on and the
  // "tasks only" of My tasks are the caller's, each time it is shown.
  const { today: _today, zone: _zone, tasks: _tasks, ...filter } = b.filter;
  if (((await one<{ n: number }>("SELECT count(*) n FROM record_views WHERE user_id=? AND workspace_id=?", user.id, b.workspaceId))?.n || 0) >= 30)
    throw new HttpError(400, "Höchstens 30 gespeicherte Ansichten.");
  const vid = id();
  await run("INSERT INTO record_views(id,user_id,workspace_id,name,config,created_at) VALUES(?,?,?,?,?,?)", vid, user.id, b.workspaceId, b.name, JSON.stringify(filter), Date.now());
  return { id: vid };
}
export async function deleteRecordView(user: Identity, input: unknown) {
  const viewId = z.uuid().parse((input as { viewId?: unknown })?.viewId);
  await run("DELETE FROM record_views WHERE id=? AND user_id=?", viewId, user.id);
  return { ok: true };
}
