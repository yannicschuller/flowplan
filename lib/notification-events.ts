// Builds the platform-independent notice (lib/notification-templates.ts)
// for a webhook event from the database: record and page titles, property
// names and readable values of what changed, the address in Flowplan, and
// the due records of a workspace for the daily digest.
import { all, one } from "./db";
import { cellText } from "./cell-text";
import { cellLabel } from "./cell-label";
import { localeTag, type Locale } from "./i18n";
import { fileIdOf, fileUrls } from "./file-cells";
import { isFormattedText, toPlain } from "./inline-markdown";
import { databaseSettings } from "./database-settings";
import { doneRule, dueDates, isDone, recordDueField } from "./database-settings-schema";
import type { Notice, NoticeEvent, NoticeItem } from "./notification-templates";
import { pageRole } from "./permissions";
import { journalLocked } from "./journal-extras";
import { visibleRows } from "./row-access";
import type { Field, Identity, Page, View } from "./types";
import { filterAsync, mapAsync } from "./each-async";

type Cells = Record<string, unknown>;
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
export const recordUrl = (pageId: string, rowId?: string | null) =>
  `${appUrl()}/#page=${pageId}${rowId ? `&row=${rowId}` : ""}`;

const fieldsOf = async (pageId: string) => {
  const raw = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId);
  return raw ? (JSON.parse(raw.fields) as Field[]) : [];
};
const viewsOf = async (pageId: string) => {
  try {
    const views = JSON.parse((await one<{ views: string | null }>("SELECT views FROM databases WHERE page_id=?", pageId))?.views || "[]");
    return Array.isArray(views) ? (views as View[]) : [];
  } catch {
    return [];
  }
};
export const titleOf = (fields: Field[], cells: Cells) => cellText(cells[fields[0]?.id || "title"]).trim();

// Titles of related records as `reader` (the person a webhook speaks for)
// may read them: records of the relation's database only, a database they
// may open (not behind a PIN they have not entered), never private records
// (the channel is not a person) nor records hidden from them.
async function relatedTitles(field: Field, ids: string[], reader: Identity | null | undefined) {
  if (!reader || !field.relationPage || !ids.length) return [];
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", field.relationPage);
  if (!page || !(await pageRole(reader, page)) || (await journalLocked(reader, page))) return [];
  const stored = (await mapAsync(ids, async (rid) =>
    await one<{ id: string; cells: string; access: string; created_by: string | null }>(
      "SELECT id,cells,access,created_by FROM rows WHERE id=? AND page_id=? AND access!='private'",
      rid,
      page.id,
    ))).filter((r): r is NonNullable<typeof r> => !!r);
  const target = await fieldsOf(page.id);
  return (await visibleRows(reader, page, stored)).map((r) => titleOf(target, JSON.parse(r.cells)));
}

// A cell as people read it: names instead of user IDs, ✓ for checkboxes.
// Numbers in the property's format and the language of the webhook's
// messages; dates stay ISO.
async function display(field: Field, value: unknown, reader: Identity | null | undefined, page: { id: string; fields: Field[] }, lang: Locale): Promise<string> {
  if (value === null || value === undefined || value === "") return "";
  if (field.type === "checkbox") return value === true ? "✓" : "✗";
  if (field.type === "person" || field.type === "created_by" || field.type === "updated_by") {
    const ids = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string").slice(0, 20);
    return (await mapAsync(ids, async (uid) => (await one<{ name: string }>("SELECT name FROM users WHERE id=?", uid))?.name || "?")).join(", ");
  }
  if (field.type === "relation") {
    const ids = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string").slice(0, 10);
    return (await relatedTitles(field, ids, reader)).filter(Boolean).join(", ");
  }
  if (field.type === "number") return cellLabel(field, value, { tag: localeTag(lang) });
  if (field.type === "checklist") return cellLabel(field, value);
  if (field.type === "files") {
    const files = fileUrls(value).slice(0, 20);
    return (await mapAsync(files, async (url) => { const fid = fileIdOf(url); return fid ? ((await one<{ name: string }>("SELECT name FROM files WHERE id=? AND page_id=?", fid, page.id))?.name ?? "") : url; })).filter(Boolean).join(", ");
  }
  if (field.type === "sprint") return (await databaseSettings(page.id)).sprints?.find((s) => s.id === value)?.name ?? "";
  if (isFormattedText(field, page.fields)) return toPlain(cellText(value));
  if (typeof value === "object" && !Array.isArray(value)) return "";
  return cellText(value);
}

// `reader`: the person the notice goes out for (titles of related records
// only as far as they may read them). `lang`: the language of the messages.
export async function buildNotice(event: NoticeEvent, data: Record<string, unknown>, actor?: string | null, reader?: Identity | null, lang: Locale = "de"): Promise<Notice> {
  const pageId = typeof data.pageId === "string" ? data.pageId : "";
  const rowId = typeof data.rowId === "string" ? data.rowId : null;
  const page = pageId ? (await one<{ title: string; parent_id: string | null }>("SELECT title,parent_id FROM pages WHERE id=?", pageId)) : undefined;
  const notice: Notice = {
    event,
    title: page?.title || "",
    page: "",
    url: pageId ? recordUrl(pageId, rowId) : appUrl(),
    actor: actor || "",
    at: new Date().toISOString(),
    changes: [],
    text: typeof data.text === "string" ? data.text : undefined,
  };
  if (event === "page.created") {
    notice.title = typeof data.title === "string" ? data.title : notice.title;
    const parent = page?.parent_id ? (await one<{ title: string }>("SELECT title FROM pages WHERE id=?", page.parent_id)) : undefined;
    notice.page = parent?.title || "";
    return notice;
  }
  notice.page = page?.title || "";
  if (!rowId) return notice;
  const fields = await fieldsOf(pageId);
  const stored = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId);
  const cells = (data.cells && typeof data.cells === "object" ? data.cells : stored ? JSON.parse(stored.cells) : {}) as Cells;
  notice.title = fields[0]?.type === "number" ? cellLabel(fields[0], cells[fields[0].id], { tag: localeTag(lang) }) : titleOf(fields, cells);
  const shown =
    event === "row.updated"
      ? fields.filter((f) => Array.isArray(data.changed) && data.changed.includes(f.id))
      : event === "row.created" || event === "form.submitted"
        ? (await filterAsync(fields.slice(1), async (f) => await display(f, cells[f.id], reader, { id: pageId, fields }, lang)))
        : [];
  notice.changes = await mapAsync(shown.slice(0, 20), async (f) => ({ name: f.name, value: await display(f, cells[f.id], reader, { id: pageId, fields }, lang) }));
  return notice;
}

// Open records of the workspace (or one database) due on `day` or earlier,
// soonest first. Private records stay out: the channel is not a person.
// With a `reader` (the person a webhook speaks for) only databases and
// records they may read, without properties hidden from them.
export async function dueItems(workspaceId: string, pageId: string | null, day: string, limit = 100, reader?: Identity) {
  const items: (NoticeItem & { pageId: string; rowId: string })[] = [];
  const pages = await all<Page>(
    "SELECT p.* FROM pages p JOIN databases d ON d.page_id=p.id WHERE p.workspace_id=? AND p.deleted_at IS NULL AND (? IS NULL OR p.id=?)",
    workspaceId,
    pageId,
    pageId,
  );
  for (const page of pages) {
    if (reader && !(await pageRole(reader, page))) continue;
    const fields = await fieldsOf(page.id);
    const settings = await databaseSettings(page.id);
    // The database's due date (setting or name guess, a range's end, #1295);
    // "no due date": skipped.
    const due = dueDates(fields, settings, await viewsOf(page.id));
    if (!due) continue;
    const rule = doneRule(fields, settings);
    const stored = await all<{ id: string; cells: string; access: string; created_by: string | null }>(
      "SELECT id,cells,access,created_by FROM rows WHERE page_id=? AND access!='private'",
      page.id,
    );
    for (const row of reader ? (await visibleRows(reader, page, stored)) : stored) {
      const cells = JSON.parse(row.cells) as Cells;
      const value = cells[recordDueField(due, cells)!.id];
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) continue;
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
