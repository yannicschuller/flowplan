// Builds the platform-independent notice (modules/notifications/notification-templates.ts)
// for a webhook event from the database: record and page titles, property
// names and readable values of what changed, the address in Flowplan, and
// the due records of a workspace for the daily digest.
import { z } from "zod";
import { and, eq, ne } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { cellText } from "@/modules/shared/cell-text";
import { fileIdOf, fileUrls } from "@/modules/shared/file-cells";
import { isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { notificationHooks } from "./notification-hooks";
import { doneRule, dueSetting, guessDueField, isDone, type DoneDueSettings } from "@/modules/shared/done-rule";
import type { Notice, NoticeEvent, NoticeItem } from "./notification-templates";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/workspaces/page-lock-check";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { filterAsync, mapAsync } from "@/modules/shared/each-async";

type Cells = Row["cells"];
type NoticeData = { pageId?: unknown; rowId?: unknown; title?: unknown; text?: unknown; cells?: unknown; changed?: unknown };
const noticeText = z.string();
function isNoticeText(value: Cells[string]): value is string {
  return noticeText.safeParse(value).success;
}
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
export const recordUrl = (pageId: string, rowId?: string | null) =>
  `${appUrl()}/#page=${pageId}${rowId ? `&row=${rowId}` : ""}`;

const fieldsOf = async (pageId: string): Promise<Field[]> => {
  const [raw] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  return raw ? JSON.parse(raw.fields) : [];
};
// A database's calendar and timeline views, for the end of a range (#1295).
const rangeViews = z.array(z.looseObject({ type: z.string(), dateField: z.string().optional(), endDateField: z.string().optional(), default: z.boolean().optional() }));
type RangeView = z.output<typeof rangeViews>[number];
const viewsOf = async (pageId: string): Promise<RangeView[]> => {
  const [raw] = await orm.select({ views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  try {
    return rangeViews.safeParse(JSON.parse(raw?.views || "[]")).data ?? [];
  } catch {
    return [];
  }
};
// The due date of a database's records (#1295), as
// modules/database-model/database-settings-schema.ts dueDates() and
// recordDueField() read it (that module is above this one): the configured
// property; chosen automatically and the start of a calendar or timeline
// view's range, the range's end, with the start for a record whose end is
// empty.
function dueDates(fields: Field[], settings: DoneDueSettings, views: RangeView[]): { field: Field; start?: Field } | undefined {
  const setting = dueSetting(fields, settings);
  if (setting.mode === "none") return undefined;
  if (setting.mode === "field") return { field: setting.field };
  const found = guessDueField(fields) || fields.find((f) => f.type === "date");
  if (!found) return undefined;
  const rank = (v: RangeView) => (v.default ? 0 : v.type === "calendar" ? 1 : 2);
  const end = views
    .filter((v) => (v.type === "calendar" || v.type === "timeline") && v.dateField === found.id && v.endDateField && v.endDateField !== found.id)
    .map((v, index) => ({ v, index }))
    .sort((a, b) => rank(a.v) - rank(b.v) || a.index - b.index)
    .map(({ v }) => fields.find((f) => f.id === v.endDateField && f.type === "date"))
    .find((f) => f !== undefined);
  return end ? { field: end, start: found } : { field: found };
}
function recordDueField(due: { field: Field; start?: Field }, cells: Cells) {
  const value = cells[due.field.id];
  return due.start && (value === undefined || value === null || value === "") ? due.start : due.field;
}
export const titleOf = (fields: Field[], cells: Cells) => cellText(cells[fields[0]?.id || "title"]).trim();

// Titles of related records as `reader` (the person a webhook speaks for)
// may read them: records of the relation's database only, a database they
// may open (not behind a PIN they have not entered), never private records
// (the channel is not a person) nor records hidden from them.
async function relatedTitles(field: Field, ids: string[], reader: Identity | null | undefined) {
  if (!reader || !field.relationPage || !ids.length) return [];
  // The whole page row goes to pageRole and journalLocked: raw, so no column is left out.
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", field.relationPage);
  if (!page || !(await pageRole(reader, page)) || (await journalLocked(reader, page))) return [];
  const r = rowsTable;
  const stored = (await mapAsync(ids, async (rid) =>
    (await orm
      .select({ id: r.id, cells: r.cells, access: r.access, created_by: r.created_by })
      .from(r)
      .where(and(eq(r.id, rid), eq(r.page_id, page.id), ne(r.access, "private")))
      .limit(1))[0])).filter((row): row is NonNullable<typeof row> => !!row);
  const target = await fieldsOf(page.id);
  return (await notificationHooks().recordAccess.visibleRows(reader, page, stored)).map((r) => titleOf(target, JSON.parse(r.cells)));
}

// How many are ticked, as modules/database-model/cell-label.ts writes it
// (above this module's layer).
const checklistItem = z.object({ done: z.unknown().optional() });
const checklistText = (value: Cells[string]) => {
  const items = (Array.isArray(value) ? value : []).flatMap((item) => checklistItem.safeParse(item).data ?? []);
  return items.length ? `${items.filter((item) => item.done).length}/${items.length}` : "";
};

// A cell as people read it: names instead of user IDs, ✓ for checkboxes.
// Dates stay ISO: the channel has no reader whose language would fit.
async function display(field: Field, value: Cells[string], reader: Identity | null | undefined, page: { id: string; fields: Field[] }): Promise<string> {
  if (value === null || value === undefined || value === "") return "";
  if (field.type === "checkbox") return value === true ? "✓" : "✗";
  if (field.type === "person" || field.type === "created_by" || field.type === "updated_by") {
    const ids = (Array.isArray(value) ? value : [value]).filter(isNoticeText).slice(0, 20);
    return (await mapAsync(ids, async (uid) => (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, uid)).limit(1))[0]?.name || "?")).join(", ");
  }
  if (field.type === "relation") {
    const ids = (Array.isArray(value) ? value : [value]).filter(isNoticeText).slice(0, 10);
    return (await relatedTitles(field, ids, reader)).filter(Boolean).join(", ");
  }
  if (field.type === "checklist") return checklistText(value);
  if (field.type === "files") {
    const f = filesTable;
    const names = await mapAsync(fileUrls(value).slice(0, 20), async (url) => {
      const fid = fileIdOf(url);
      if (!fid) return url;
      return (await orm.select({ name: f.name }).from(f).where(and(eq(f.id, fid), eq(f.page_id, page.id))).limit(1))[0]?.name ?? "";
    });
    return names.filter(Boolean).join(", ");
  }
  if (field.type === "sprint") return (await notificationHooks().databases.settings(page.id)).sprints?.find((s) => s.id === value)?.name ?? "";
  if (isFormattedText(field, page.fields)) return toPlain(cellText(value));
  if (z.util.isObject(value)) return "";
  return cellText(value);
}

// `reader`: the person the notice goes out for (titles of related records
// only as far as they may read them).
export async function buildNotice(event: NoticeEvent, data: NoticeData, actor?: string | null, reader?: Identity | null): Promise<Notice> {
  const pageId = isNoticeText(data.pageId) ? data.pageId : "";
  const rowId = isNoticeText(data.rowId) ? data.rowId : null;
  const p = pagesTable;
  const page = pageId ? (await orm.select({ title: p.title, parent_id: p.parent_id }).from(p).where(eq(p.id, pageId)).limit(1))[0] : undefined;
  const notice: Notice = {
    event,
    title: page?.title || "",
    page: "",
    url: pageId ? recordUrl(pageId, rowId) : appUrl(),
    actor: actor || "",
    at: new Date().toISOString(),
    changes: [],
    text: isNoticeText(data.text) ? data.text : undefined,
  };
  if (event === "page.created") {
    notice.title = isNoticeText(data.title) ? data.title : notice.title;
    const parent = page?.parent_id ? (await orm.select({ title: p.title }).from(p).where(eq(p.id, page.parent_id)).limit(1))[0] : undefined;
    notice.page = parent?.title || "";
    return notice;
  }
  notice.page = page?.title || "";
  if (!rowId) return notice;
  const fields = await fieldsOf(pageId);
  const [stored] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1);
  const cells: Cells = z.util.isObject(data.cells) || Array.isArray(data.cells) ? data.cells : stored ? JSON.parse(stored.cells) : {};
  notice.title = titleOf(fields, cells);
  const shown =
    event === "row.updated"
      ? fields.filter((f) => Array.isArray(data.changed) && data.changed.includes(f.id))
      : event === "row.created" || event === "form.submitted"
        ? (await filterAsync(fields.slice(1), async (f) => await display(f, cells[f.id], reader, { id: pageId, fields })))
        : [];
  notice.changes = await mapAsync(shown.slice(0, 20), async (f) => ({ name: f.name, value: await display(f, cells[f.id], reader, { id: pageId, fields }) }));
  return notice;
}

// Open records of the workspace (or one database) due on `day` or earlier,
// soonest first. Private records stay out: the channel is not a person.
// With a `reader` (the person a webhook speaks for) only databases and
// records they may read, without properties hidden from them.
export async function dueItems(workspaceId: string, pageId: string | null, day: string, limit = 100, reader?: Identity) {
  const items: (NoticeItem & { pageId: string; rowId: string })[] = [];
  // Whole page rows go to pageRole and visibleRows: raw, so no column is left out.
  const pages = await all<Page>(
    "SELECT p.* FROM pages p JOIN databases d ON d.page_id=p.id WHERE p.workspace_id=? AND p.deleted_at IS NULL AND (? IS NULL OR p.id=?)",
    workspaceId,
    pageId,
    pageId,
  );
  for (const page of pages) {
    if (reader && !(await pageRole(reader, page))) continue;
    const fields = await fieldsOf(page.id);
    const settings = await notificationHooks().databases.settings(page.id);
    // The database's due date (setting or name guess, a range's end, #1295);
    // "no due date": skipped.
    const due = dueDates(fields, settings, await viewsOf(page.id));
    if (!due) continue;
    const rule = doneRule(fields, settings);
    const r = rowsTable;
    const stored = await orm
      .select({ id: r.id, cells: r.cells, access: r.access, created_by: r.created_by })
      .from(r)
      .where(and(eq(r.page_id, page.id), ne(r.access, "private")));
    for (const row of reader ? (await notificationHooks().recordAccess.visibleRows(reader, page, stored)) : stored) {
      const cells: Cells = JSON.parse(row.cells);
      const value = cells[recordDueField(due, cells).id];
      if (!isNoticeText(value) || !/^\d{4}-\d{2}-\d{2}/.test(value)) continue;
      const date = value.slice(0, 10);
      if (date > day || isDone(rule, cells)) continue;
      items.push({ pageId: page.id, rowId: row.id, title: titleOf(fields, cells), page: page.title, due: date, url: recordUrl(page.id, row.id), overdue: date < day });
    }
  }
  return items.sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title)).slice(0, limit);
}

// Local day and time in a time zone ("2026-10-21", "08:05").
export function localClock(now: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}
