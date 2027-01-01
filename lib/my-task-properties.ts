// The properties of a task record shown in My tasks (#820): a record of a
// task database shows, on its board card and in its list row, the
// properties its database's board view shows on its cards – the first board
// view's visible properties in that view's order (components/database-
// view.tsx, lib/card-fields.ts). Each person can choose others per database
// under "Eigenschaften" in My tasks (command `tasks.properties`), stored on
// the server (my_task_properties: no row – the board's; a row – exactly its
// list, also an empty one).
//
// Not offered, as My tasks shows them already or cannot show them compactly:
// the title, the status, the due date, the person properties (the avatars),
// the ticket ID, and properties computed from other records or files
// (formulas, rollups, progress, time, files, checklists).
//
// Permissions: only properties the reader may read (hidden ones are neither
// offered nor sent; lib/cross-records.ts strips their cells), relation
// titles only of records the reader may see – in a database they may read,
// not behind a journal PIN still to be entered, with its title readable;
// related records they may not see are left out, not named.
import { z } from "zod";
import { recordTitle } from "./record-title";
import { all, one, run } from "./db";
import { HttpError } from "./auth";
import { requirePage } from "./permissions";
import { journalLocked } from "./journal-extras";
import { visibleRows } from "./row-access";
import { hiddenFieldsFor } from "./field-access";
import { cellText } from "./cell-text";
import { isFormattedText, toPlain } from "./inline-markdown";
import { isEmptyValue } from "./empty-value";
import { optionColor, type OptionColor } from "./option-colors";
import { isTagField } from "./page-properties";
import { contextTags } from "./page-properties-server";
import { viewHiddenFields } from "./view-toolbar";
import { databaseSettings } from "./database-settings";
import { doneRule, dueField, type DatabaseSettings } from "./database-settings-schema";
import type { Field, FieldType, Identity, Page, Row, View } from "./types";

// The kinds of property My tasks can show.
export const MY_TASK_PROPERTY_TYPES: readonly FieldType[] = [
  "select",
  "multiselect",
  "relation",
  "text",
  "number",
  "date",
  "checkbox",
  "url",
  "email",
  "phone",
  "aliases",
  "sprint",
  "created_at",
  "updated_at",
  "created_by",
  "updated_by",
];
// At most this many properties per database (chosen or from the board).
export const MY_TASK_PROPERTIES_MAX = 12;

// What the client needs of a property to show its value.
export type TaskPropertyField = Pick<Field, "id" | "name" | "type" | "format" | "timeFormat" | "decimals" | "unit">;
// A value as sent: options with their colours, related records with their
// titles, people with their names; else the stored value.
export type TaskPropertyValue =
  | { kind: "options"; values: { text: string; color: OptionColor | null }[] }
  | { kind: "records"; values: { pageId: string; rowId: string; title: string; icon: string }[] }
  | { kind: "people"; values: { id: string; name: string }[] }
  | { kind: "text"; value: string }
  | { kind: "number"; value: number }
  | { kind: "checkbox"; value: true };
// Per database in the answer: what can be chosen and what is shown.
export type TaskPropertiesOfDatabase = {
  databaseId: string;
  title: string;
  icon: string;
  fields: TaskPropertyField[];
  shown: string[];
  // The person's own choice (else the board's).
  custom: boolean;
};

const brief = (f: Field): TaskPropertyField => {
  const out: TaskPropertyField = { id: f.id, name: f.name, type: f.type };
  if (f.format) out.format = f.format;
  if (f.timeFormat) out.timeFormat = f.timeFormat;
  if (f.decimals !== undefined) out.decimals = f.decimals;
  if (f.unit) out.unit = f.unit;
  return out;
};

// The properties a person may pick for a database: readable, of a kind My
// tasks shows, not shown otherwise. `skip`: the status and due date
// properties My tasks reads (lib/cross-records.ts).
export function choosableFields(fields: Field[], hidden: Set<string>, skip: readonly (string | undefined)[]) {
  const skipped = new Set(skip.filter(Boolean));
  return fields.filter(
    (f, i) => i > 0 && !hidden.has(f.id) && !skipped.has(f.id) && MY_TASK_PROPERTY_TYPES.includes(f.type),
  );
}
// The board's choice: the first board view's visible properties in its
// order, among those that can be chosen. No board: none.
export function boardFields(views: View[], fields: Field[], choosable: Field[]): string[] {
  const board = views.find((v) => v.type === "board");
  if (!board) return [];
  const hidden = new Set(viewHiddenFields(board, fields));
  return inBoardOrder(views, choosable)
    .filter((f) => !hidden.has(f.id))
    .slice(0, MY_TASK_PROPERTIES_MAX)
    .map((f) => f.id);
}
// In the board's order of properties (as its cards show them); without a
// board, as in the database.
function inBoardOrder(views: View[], list: Field[]) {
  const order = views.find((v) => v.type === "board")?.fieldOrder;
  if (!order) return list;
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : 999);
  return [...list].sort((a, b) => rank(a.id) - rank(b.id));
}

// The person's choices for some databases, in one query.
export async function chosenProperties(userId: string, databaseIds: readonly string[]) {
  const out = new Map<string, string[]>();
  for (let i = 0; i < databaseIds.length; i += 500) {
    const chunk = databaseIds.slice(i, i + 500);
    if (!chunk.length) continue;
    for (const row of await all<{ database_id: string; fields: string }>(
      `SELECT database_id,fields FROM my_task_properties WHERE user_id=? AND database_id IN (${chunk.map(() => "?").join(",")})`,
      userId,
      ...chunk,
    )) {
      try {
        const list = JSON.parse(row.fields);
        out.set(row.database_id, Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : []);
      } catch {
        out.set(row.database_id, []);
      }
    }
  }
  return out;
}

// What My tasks shows of one database: the fields to choose from (in the
// board's order), the ones shown and whether they are the person's own.
export function shownProperties(
  page: Pick<Page, "id" | "title" | "icon">,
  fields: Field[],
  views: View[],
  hidden: Set<string>,
  skip: readonly (string | undefined)[],
  chosen: string[] | undefined,
): TaskPropertiesOfDatabase & { full: Field[] } {
  const choosable = choosableFields(fields, hidden, skip);
  const board = boardFields(views, fields, choosable);
  const ordered = inBoardOrder(views, choosable);
  const shown = chosen
    ? ordered.filter((f) => chosen.includes(f.id)).slice(0, MY_TASK_PROPERTIES_MAX).map((f) => f.id)
    : board;
  return {
    databaseId: page.id,
    title: page.title,
    icon: page.icon,
    fields: ordered.map(brief),
    shown,
    custom: !!chosen,
    full: ordered.filter((f) => shown.includes(f.id)),
  };
}

// The values of the shown properties of one record; people and related
// records only as ids yet (resolved for all records at once below).
type RawValue =
  | TaskPropertyValue
  | { kind: "personIds"; ids: string[] }
  | { kind: "relationIds"; pageId: string; ids: string[] };
export type RawValues = Record<string, RawValue>;
export function rawValues(
  row: Pick<Row, "cells" | "created_at" | "updated_at" | "created_by" | "updated_by">,
  shown: Field[],
  settings: DatabaseSettings | undefined,
  tagColor: (name: string) => OptionColor | null,
  // All properties of the database: which text is formatted (#126).
  fields: Field[] = shown,
): RawValues {
  const out: RawValues = {};
  for (const f of shown) {
    const v =
      f.type === "created_at" || f.type === "updated_at" || f.type === "created_by" || f.type === "updated_by" ? row[f.type] : row.cells[f.id];
    if (isEmptyValue(v, f.type)) continue;
    if (f.type === "select" || f.type === "multiselect") {
      const values = (Array.isArray(v) ? v : [v])
        .map((x) => cellText(x))
        .filter((x) => !!x.trim())
        .map((text) => ({ text, color: isTagField(f) ? tagColor(text) : (optionColor(f, text) ?? null) }));
      if (values.length) out[f.id] = { kind: "options", values };
    } else if (f.type === "relation") {
      const ids = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string" && !!x);
      if (ids.length && f.relationPage) out[f.id] = { kind: "relationIds", pageId: f.relationPage, ids };
    } else if (f.type === "created_by" || f.type === "updated_by") {
      if (typeof v === "string") out[f.id] = { kind: "personIds", ids: [v] };
    } else if (f.type === "checkbox") out[f.id] = { kind: "checkbox", value: true };
    else if (f.type === "number") {
      const n = Number(v);
      if (Number.isFinite(n) && v !== "") out[f.id] = { kind: "number", value: n };
    } else if (f.type === "sprint") {
      const name = settings?.sprints?.find((s) => s.id === v)?.name;
      if (name) out[f.id] = { kind: "text", value: name };
    } else {
      const text = isFormattedText(f, fields) ? toPlain(cellText(v)) : cellText(v);
      if (text.trim()) out[f.id] = { kind: "text", value: text.slice(0, 300) };
    }
  }
  return out;
}

// The colours of the workspace's tags for tag properties (#79), once per space.
export function tagColors(workspaceId: string) {
  const cache = new Map<string, Map<string, OptionColor>>();
  return async (spaceId: string | null) => {
    const key = spaceId || "";
    if (!cache.has(key))
      cache.set(key, new Map((await contextTags(workspaceId, spaceId)).map((tag) => [tag.name.toLowerCase(), tag.color as OptionColor])));
    const colors = cache.get(key)!;
    return (name: string) => colors.get(name.toLowerCase()) ?? "gray";
  };
}

// People and related records of all records at once: names from one query
// per 500 people, titles from one query per related database, with the
// reader's access checked per database and record.
export async function resolveValues(
  user: Identity,
  workspaceId: string,
  records: RawValues[],
  names: Map<string, string>,
): Promise<Record<string, TaskPropertyValue>[]> {
  const wanted = new Map<string, Set<string>>();
  const people = new Set<string>();
  for (const values of records)
    for (const v of Object.values(values)) {
      if (v.kind === "relationIds") {
        if (!wanted.has(v.pageId)) wanted.set(v.pageId, new Set());
        for (const id of v.ids) wanted.get(v.pageId)!.add(id);
      } else if (v.kind === "personIds") for (const id of v.ids) if (!names.has(id)) people.add(id);
    }
  const ids = [...people];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const u of await all<{ id: string; name: string }>(`SELECT id,name FROM users WHERE id IN (${chunk.map(() => "?").join(",")})`, ...chunk))
      names.set(u.id, u.name);
  }
  const titles = new Map<string, { title: string; icon: string }>();
  for (const [pageId, rowIds] of wanted) {
    let page: Page;
    try {
      page = await requirePage(user, pageId);
    } catch {
      continue;
    }
    if (page.workspace_id !== workspaceId || page.kind !== "database" || (await journalLocked(user, page))) continue;
    const raw = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId);
    if (!raw) continue;
    const fields = JSON.parse(raw.fields) as Field[];
    const title = fields[0];
    const hidden = await hiddenFieldsFor(user, page, fields);
    const list = [...rowIds];
    for (let i = 0; i < list.length; i += 500) {
      const chunk = list.slice(i, i + 500);
      const rows = await visibleRows(
        user,
        page,
        await all<{ id: string; access: string; created_by: string; icon: string | null; cells: string }>(
          `SELECT id,access,created_by,icon,cells FROM rows WHERE page_id=? AND id IN (${chunk.map(() => "?").join(",")})`,
          pageId,
          ...chunk,
        ),
      );
      for (const r of rows) {
        let text = "";
        if (title && !hidden.has(title.id))
          try {
            text = await recordTitle(fields, JSON.parse(r.cells), undefined, { reader: user });
          } catch {}
        titles.set(`${pageId}:${r.id}`, { title: text.slice(0, 200), icon: r.icon || "" });
      }
    }
  }
  return records.map((values) => {
    const out: Record<string, TaskPropertyValue> = {};
    for (const [fieldId, v] of Object.entries(values)) {
      if (v.kind === "relationIds") {
        const found = v.ids.flatMap((rowId) => {
          const t = titles.get(`${v.pageId}:${rowId}`);
          return t ? [{ pageId: v.pageId, rowId, title: t.title, icon: t.icon }] : [];
        });
        if (found.length) out[fieldId] = { kind: "records", values: found.slice(0, 10) };
      } else if (v.kind === "personIds") {
        const found = v.ids.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! }));
        if (found.length) out[fieldId] = { kind: "people", values: found };
      } else out[fieldId] = v;
    }
    return out;
  });
}

/* ---------- The person's choice (command `tasks.properties`) ---------- */

export const taskPropertiesSchema = z.object({
  databaseId: z.uuid(),
  // The properties to show, in any order; null: back to the board's.
  fields: z.array(z.string().min(1).max(100)).max(100).nullable(),
});

export async function setTaskProperties(user: Identity, input: unknown) {
  const b = taskPropertiesSchema.parse(input);
  const page = await requirePage(user, b.databaseId);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  if (b.fields === null) {
    await run("DELETE FROM my_task_properties WHERE user_id=? AND database_id=?", user.id, page.id);
    return { databaseId: page.id, fields: null };
  }
  const raw = await one<{ fields: string; views: string | null }>("SELECT fields,views FROM databases WHERE page_id=?", page.id);
  const fields = JSON.parse(raw?.fields || "[]") as Field[];
  let views: View[] = [];
  try {
    const parsed = JSON.parse(raw?.views || "[]");
    if (Array.isArray(parsed)) views = parsed;
  } catch {}
  const hidden = await hiddenFieldsFor(user, page, fields);
  // Only properties the person may read and My tasks can show (not the
  // status and due date it reads).
  const settings = await databaseSettings(page.id);
  const choosable = choosableFields(fields, hidden, [doneRule(fields, settings)?.field.id, dueField(fields, settings, views)?.id]);
  const kept = [...new Set(b.fields)].filter((id) => choosable.some((f) => f.id === id)).slice(0, MY_TASK_PROPERTIES_MAX);
  await run(
    "INSERT INTO my_task_properties(user_id,database_id,fields,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,database_id) DO UPDATE SET fields=excluded.fields,updated_at=excluded.updated_at",
    user.id,
    page.id,
    JSON.stringify(kept),
    Date.now(),
  );
  return { databaseId: page.id, fields: kept };
}
