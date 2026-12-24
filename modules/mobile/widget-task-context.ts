// #1033: the tasks widget of the apps ("Meine Aufgaben" on the home screen)
// shows a second line under each task – what the task belongs to and its
// tags – instead of only the database's name:
//
//   context  the record the task belongs to, with its database
//            ("Projekte › Website-Relaunch"):
//            - a task in a record's document: that record (#1027,
//              modules/tasks/task-record-context.ts);
//            - a record (a task database's entry): the record of its first
//              relation property with a value – a project, a customer; the
//              parent task of a subtask only when there is no other.
//   tags     up to MAX_TAGS tag names: a record's tag properties
//            (modules/databases/tag-fields.ts), a document's page tags.
//
// Only what the person may read in the web app: a relation or tag property
// hidden from them gives nothing, a related record they may not open (a
// private record, another workspace, a database behind a journal PIN) or
// whose title property is hidden from them gives no context. Nothing at all
// from end-to-end encrypted spaces (the server cannot read them anyway) or
// pages behind a journal PIN. Looked up only for the tasks sent (at most
// MAX_ITEMS); both fields are optional and left out when empty, so app
// builds without them read the answer as before.
import { z } from "zod";
import { one } from "@/modules/platform/db";
import { cellText } from "@/modules/shared/cell-text";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { isTagField } from "@/modules/shared/tag-field";
import { pageTagNames } from "@/modules/documents/page-properties-server";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { taskRecordContexts } from "@/modules/tasks/task-record-context";
import { clip, pageAccess, untitled, type Access } from "./widget-page-access";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

export const MAX_TAGS = 3;
const CONTEXT = 40;
const DATABASE = 30;
const TAG = 24;

export type WidgetTaskContext = { title: string; database: string };
export type WidgetTaskDetails = { context?: WidgetTaskContext; tags?: string[] };
type TaskRef = { source: "doc" | "row"; pageId: string; rowId: string | null };

const textValue = z.string();
const isText = (value: Row["cells"][string]): value is string => textValue.safeParse(value).success;

const parseJson = <T>(text: string | T | null | undefined, fallback: T): T => {
  if (!isText(text)) return text ?? fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
};

// The tag names of a cell of a tag property, without duplicates, capped.
export function tagNames(values: unknown[], max = MAX_TAGS): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const name = cellText(value).replace(/\s+/g, " ").trim().replace(/^#/, "");
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(clip(name, TAG));
    if (out.length >= max) break;
  }
  return out;
}

const relationIds = (value: Row["cells"][string]): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is string => isText(v) && !!v);

type Database = { access: Access; fields: Field[]; shown: Field[]; hiddenRows: Set<string> };

// The details of each task, in the order given.
export async function widgetTaskDetails(user: Identity, tasks: readonly TaskRef[]): Promise<WidgetTaskDetails[]> {
  const accesses = new Map<string, Promise<Access | null>>();
  // Readable: not behind a PIN, not end-to-end encrypted.
  const access = (pageId: string) => {
    if (!accesses.has(pageId)) accesses.set(pageId, pageAccess(user, pageId).then((a) => (a && !a.locked && !a.encrypted ? a : null)));
    return accesses.get(pageId)!;
  };
  const databases = new Map<string, Promise<Database | null>>();
  const database = (pageId: string) => {
    if (!databases.has(pageId))
      databases.set(
        pageId,
        (async () => {
          const found = await access(pageId);
          if (!found || found.page.kind !== "database") return null;
          const fields = parseJson<Field[]>((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields, []);
          return { access: found, fields, shown: await visibleFields(user, found.page, fields), hiddenRows: await hiddenRowIds(user, found.page) };
        })(),
      );
    return databases.get(pageId)!;
  };
  const cellsOf = async (pageId: string, rowId: string) =>
    parseJson<Row["cells"]>((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", rowId, pageId))?.cells, {});

  // The title of a related record, when the person may open it and read its title.
  const relatedTitle = async (from: Page, targetId: string, rowIds: string[]): Promise<WidgetTaskContext | null> => {
    const target = await database(targetId);
    if (!target || target.access.page.workspace_id !== from.workspace_id) return null;
    const titleField = target.fields[0];
    if (!titleField || (await hiddenFieldsFor(user, target.access.page, target.fields)).has(titleField.id)) return null;
    for (const rowId of rowIds.slice(0, 20)) {
      if (target.hiddenRows.has(rowId)) continue;
      const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", rowId, targetId);
      if (!row) continue;
      const title = cellText(parseJson<Row["cells"]>(row.cells, {})[titleField.id]).replace(/\s+/g, " ").trim();
      return { title: clip(title || untitled(), CONTEXT), database: clip(target.access.page.title || untitled(), DATABASE) };
    }
    return null;
  };

  // Tasks in records' documents: the #1027 context, looked up at once.
  const inRecords = tasks.filter((t) => t.source === "doc" && t.rowId);
  const readable = (await Promise.all(inRecords.map(async (t) => ((await database(t.pageId)) ? t : null)))).filter((t): t is TaskRef => !!t);
  const records = await taskRecordContexts(user, readable);

  const out: WidgetTaskDetails[] = [];
  for (const task of tasks) {
    const details: WidgetTaskDetails = {};
    const page = await access(task.pageId);
    if (!page) {
      out.push(details);
      continue;
    }
    if (task.rowId && page.page.kind === "database") {
      const db = await database(task.pageId);
      if (!db || db.hiddenRows.has(task.rowId)) {
        out.push(details);
        continue;
      }
      const cells = await cellsOf(task.pageId, task.rowId);
      const tags = tagNames(db.shown.filter(isTagField).flatMap((f) => {
        const value = cells[f.id];
        return Array.isArray(value) ? value : [];
      }));
      if (tags.length) details.tags = tags;
      if (task.source === "doc") {
        const record = records.get(`${task.pageId}:${task.rowId}`);
        if (record) details.context = { title: clip(record.title || untitled(), CONTEXT), database: clip(page.page.title || untitled(), DATABASE) };
      } else {
        // The first relation with a value; a subtask's parent only without another.
        const relations = db.shown.filter((f) => f.type === "relation" && f.relationPage && relationIds(cells[f.id]).length);
        for (const field of [...relations.filter((f) => !f.parent), ...relations.filter((f) => f.parent)]) {
          const context = await relatedTitle(page.page, field.relationPage!, relationIds(cells[field.id]));
          if (context) {
            details.context = context;
            break;
          }
        }
      }
    } else if (!task.rowId) {
      // A task in a document or journal day: the page's tags.
      const tags = tagNames(await pageTagNames(task.pageId));
      if (tags.length) details.tags = tags;
    }
    out.push(details);
  }
  return out;
}
