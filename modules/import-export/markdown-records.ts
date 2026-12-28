// Markdown files with YAML frontmatter into the records of a database (as
// Obsidian keeps notes): the title from "title:", the first heading or the
// file name, properties from the frontmatter by name, the rest as the
// record document. Missing properties can be created with a guessed type.
import { parseCheckbox, readNumber } from "@/modules/database-model/table-database";
import { isMultiPerson, personCell } from "@/modules/database-model/person-values";
import { colorOptions } from "@/modules/database-model/option-colors";
import { isTagField, syncTagFieldOptions, tagCells } from "@/modules/databases/tag-fields";
import { assertFieldsWritable } from "@/modules/record-access/field-access";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import { z } from "zod";
import { and, asc, eq, sql } from "drizzle-orm";
import { id, one, onTransactionRollback, transaction, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { filesTable } from "@/modules/platform/db-schema/files";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { ACCESS_ROW, pageRole, requirePage, type AccessRow } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { readZip } from "./archive";
import { storedDocument } from "@/modules/document-model/document-server";
import { markdownToHtmlAsync } from "./markdown-import";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { enforceUserStorage } from "@/modules/admin/user-limits";
import { cellText } from "@/modules/shared/cell-text";
import { autoDatabaseSnapshot } from "@/modules/databases/database-snapshot";
import { rowCreated } from "@/modules/workflows/automations";
import { assertRowAccess } from "@/modules/record-access/row-access";
import { replaceRowDocument, snapshotRow } from "@/modules/document-model/row-document";
import { splitFrontmatter, type FrontmatterValue } from "./frontmatter";
import { aliasField, aliasList, frontmatterAliases } from "@/modules/shared/aliases";
import { computedTypes } from "@/modules/database-model/field-computed";
import { exportTitle, importDate } from "./zip-import-fields";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { forEachAsync, mapAsync } from "@/modules/shared/each-async";
import { publishUpload } from "@/modules/platform/storage";
import { withDefaults } from "@/modules/database-model/field-defaults";

export const MAX_MARKDOWN_RECORDS = 5000;
const mimeTypes = new Map(Object.entries({
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
}));

// The files of an upload: one Markdown file or a ZIP with several.
export async function markdownEntries(name: string, bytes: Buffer) {
  if (/\.zip$/i.test(name) || (bytes[0] === 0x50 && bytes[1] === 0x4b))
    return readZip(bytes, { foreign: true, maxEntries: 12000 });
  return new Map([[posix.basename(name.replaceAll("\\", "/")) || "import.md", bytes]]);
}

const ALIASES_KEY = "aliases",
  ALIAS_KEYS = ["aliases", "alias"];
type Parsed = { path: string; title: string; values: Map<string, FrontmatterValue>; body: string; flowplanId?: string };
const recordId = z.string().regex(/^[0-9a-f-]{36}$/i);
const lower = (text: string) => text.trim().toLocaleLowerCase("de");
const isList = (value: FrontmatterValue): value is FrontmatterValue[] => Array.isArray(value);
const isNumber = (value: FrontmatterValue): value is number => z.util.getParsedType(value) === "number" || Number.isNaN(value);
const isBoolean = (value: FrontmatterValue) => value === true || value === false;
const asText = (value: FrontmatterValue): string =>
  value === null ? "" : isList(value) ? value.map(asText).filter(Boolean).join(", ") : z.util.isObject(value) ? "" : String(value);
// "[[Note]]" and "[Note](note.md)" in a list of relations mean the title.
const linkTitle = (text: string) =>
  text
    .replace(/^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/, "$1")
    .replace(/^\[([^\]]+)\]\([^)]*\)$/, "$1")
    .trim();

function parse(path: string, text: string, titleNames: string[]): Parsed {
  const { data, body } = splitFrontmatter(text);
  const values = new Map<string, FrontmatterValue>();
  let title = "";
  // The id of a record exported from Flowplan (below "flowplan:").
  const meta = Object.entries(data).find(([key]) => lower(key) === "flowplan")?.[1];
  const flowplanId = z.util.isObject(meta) ? recordId.safeParse(meta.id).data : undefined;
  // Obsidian's "aliases:" and "alias:" fill the aliases property together.
  const aliases = frontmatterAliases(data);
  if (aliases.length) values.set(ALIASES_KEY, aliases);
  for (const [key, value] of Object.entries(data)) {
    if (lower(key) === "flowplan" || value === null || ALIAS_KEYS.includes(lower(key))) continue;
    if (!title && titleNames.includes(lower(key)) && !isList(value) && !z.util.isObject(value)) title = asText(value);
    else values.set(key, value);
  }
  let rest = body.replace(/^\s*\n/, "");
  const heading = /^#\s+([^\n]+)\n?/.exec(rest);
  if (heading && (!title || lower(heading[1]) === lower(title))) {
    title ||= heading[1].trim();
    rest = rest.slice(heading[0].length);
  }
  title ||= exportTitle(posix.basename(path));
  return { path, title: title.slice(0, 1000), values, body: rest.trim(), flowplanId };
}

// The type a new property gets from the values of all files.
export function guessType(values: FrontmatterValue[]): Pick<Field, "type" | "options"> {
  const filled = values.filter((v) => v !== null && v !== "" && !(isList(v) && !v.length));
  if (filled.some(isList)) {
    const options = [...new Set(filled.flatMap((v) => (isList(v) ? v : [v])).map(asText).filter(Boolean))];
    return { type: "multiselect", options: options.slice(0, 200) };
  }
  if (filled.length && filled.every(isBoolean)) return { type: "checkbox" };
  if (filled.length && filled.every(isNumber)) return { type: "number" };
  const texts = filled.map(asText);
  if (texts.length && texts.every((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && importDate(v))) return { type: "date" };
  if (texts.length && texts.every((v) => /^https?:\/\/\S+$/i.test(v))) return { type: "url" };
  const distinct = [...new Set(texts)];
  if (distinct.length && distinct.length <= 12 && texts.length >= distinct.length * 2 && distinct.every((v) => v.length <= 60))
    return { type: "select", options: distinct };
  return { type: "text" };
}

export type MarkdownImportPlan = {
  records: number;
  matched: string[];
  missing: { name: string; type: Field["type"] }[];
  skipped: string[];
  // Files exported from this database whose record still exists.
  existing: number;
};

export type MarkdownImportResult = MarkdownImportPlan & { created?: number; updated?: number; fieldsCreated?: string[]; files?: number };
// A database's properties as stored.
async function fieldsOf(pageId: string): Promise<{ fields: string } | undefined> {
  return (await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0];
}

export async function importMarkdownRecords(
  user: Identity,
  pageId: string,
  entries: Map<string, Buffer>,
  options: { dryRun?: boolean; createMissing?: boolean; updateExisting?: boolean } = {},
): Promise<MarkdownImportResult> {
  const page = await requirePage(user, pageId, true);
  await requireUnlocked(user, page);
  if (page.kind !== "database") throw new HttpError(400, "Nur in eine Datenbank.");
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  let paths = [...entries.keys()].filter((p) => /\.(md|markdown)$/i.test(p) && !p.split("/").some((part) => part.startsWith(".")));
  // A Flowplan export: the records are in records/, index.md is the table.
  if (paths.some((p) => p.startsWith("records/"))) paths = paths.filter((p) => p.startsWith("records/"));
  if (!paths.length) throw new HttpError(400, "Keine Markdown-Dateien gefunden.");
  if (paths.length > MAX_MARKDOWN_RECORDS) throw new HttpError(413, `Maximal ${MAX_MARKDOWN_RECORDS} Einträge je Import.`);
  const raw = (await fieldsOf(page.id))!;
  const fields: Field[] = JSON.parse(raw.fields);
  const titleField = fields[0];
  const parsed = paths
    .sort((a, b) => a.localeCompare(b, "de"))
    .map((path) => parse(path, entries.get(path)!.toString("utf8"), ["title", lower(titleField?.name || "title")]));
  // Frontmatter keys to properties, by name and case-insensitive; aliases
  // go to the aliases property, whatever its name.
  const byName = new Map(fields.map((f) => [lower(f.name), f]));
  let current = fields;
  const aliasTarget = () => aliasField(current);
  const fieldFor = (key: string) => (lower(key) === ALIASES_KEY ? aliasTarget() || byName.get(key) : byName.get(lower(key)));
  const keys = new Map<string, { name: string; values: FrontmatterValue[] }>();
  for (const file of parsed)
    for (const [key, value] of file.values) {
      const entry = keys.get(lower(key)) || { name: key.slice(0, 200), values: [] };
      entry.values.push(value);
      keys.set(lower(key), entry);
    }
  // Records of this database the files came from (round trip), as far as
  // the person may change them.
  const existing = new Map<string, AccessRow>();
  for (const file of parsed) {
    if (!file.flowplanId) continue;
    const [row] = await orm
      .select(ACCESS_ROW)
      .from(rowsTable)
      .where(and(eq(rowsTable.id, file.flowplanId), eq(rowsTable.page_id, page.id)))
      .limit(1);
    if (!row) continue;
    try {
      await assertRowAccess(user, page, row, true);
      existing.set(file.path, row);
    } catch {}
  }
  const plan: MarkdownImportPlan = { records: parsed.length, matched: [], missing: [], skipped: [], existing: existing.size };
  for (const [key, entry] of keys) {
    const field = fieldFor(key);
    if (!field) plan.missing.push(key === ALIASES_KEY ? { name: "Aliases", type: "aliases" } : { name: entry.name, type: guessType(entry.values).type });
    else if (computedTypes.includes(field.type) || field.type === "sprint" || field === titleField) plan.skipped.push(field.name);
    else plan.matched.push(field.name);
  }
  if (options.dryRun) return plan;

  return await transaction(async () => {
    await autoDatabaseSnapshot(user, page);
    const next = structuredClone(fields);
    current = next;
    byName.clear();
    for (const field of next) byName.set(lower(field.name), field);
    const titleField = next[0];
    if (options.createMissing)
      for (const missing of plan.missing.slice(0, 80)) {
        const field: Field =
          missing.type === "aliases"
            ? { id: `f${id().slice(0, 8)}`, name: missing.name, type: "aliases" }
            : { id: `f${id().slice(0, 8)}`, name: missing.name, ...guessType(keys.get(lower(missing.name))!.values) };
        next.push(field);
        if (!byName.has(lower(field.name))) byName.set(lower(field.name), field);
      }
    // Records of related databases, by title, as far as the person may read them.
    const related = new Map<string, Map<string, string>>();
    const relatedTitles = async (target: string) => {
      if (!related.has(target)) {
        const map = new Map<string, string>();
        // Raw: the whole row as a Page for pageRole().
        const targetPage = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", target);
        if (targetPage && await pageRole(user, targetPage)) {
          const targetFields: Field[] = JSON.parse((await fieldsOf(target))?.fields || "[]");
          for (const row of await orm.select({ id: rowsTable.id, cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.page_id, target)).orderBy(asc(rowsTable.position))) {
            const cells: Row["cells"] = JSON.parse(row.cells);
            const name = lower(cellText(cells[targetFields[0]?.id || "title"]));
            if (name && !map.has(name)) map.set(name, row.id);
          }
        }
        related.set(target, map);
      }
      return related.get(target)!;
    };
    const members = await orm
      .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email })
      .from(usersTable)
      .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
      .where(eq(membersTable.workspace_id, page.workspace_id));
    const member = (text: string) => members.find((m) => lower(m.name) === lower(text) || lower(m.email) === lower(text))?.id;
    // Unknown choices become new options.
    const option = (field: Field, text: string) => {
      const value = text.slice(0, 200);
      if (!value) return null;
      const known = field.options?.find((o) => lower(o) === lower(value));
      if (known) return known;
      if ((field.options?.length || 0) >= 200) return null;
      field.options = [...(field.options || []), value];
      return value;
    };
    type ImportedCell = string | number | boolean | string[] | { text: string; done: boolean }[];
    const cellOf = async (field: Field, value: FrontmatterValue): Promise<ImportedCell | undefined> => {
      const list = (isList(value) ? value : [value]).map(asText).map((v) => v.trim()).filter(Boolean);
      const text = asText(value).trim();
      switch (field.type) {
        case "number": {
          const n = isNumber(value) ? value : readNumber(text);
          return n !== null && Number.isFinite(n) ? n : undefined;
        }
        case "checkbox":
          return isBoolean(value) ? value : (parseCheckbox(text) ?? text === "1");
        case "date":
          return importDate(text) ?? undefined;
        case "select":
          return option(field, list[0] || "") ?? undefined;
        case "multiselect":
          // The workspace's tags: missing ones created where allowed (#79).
          if (isTagField(field))
            return (await tagCells(user, page, [field], { [field.id]: list.flatMap((v) => (isList(value) ? [v] : v.split(",").map((x) => x.trim()))) }, false))[field.id];
          return [...new Set(list.flatMap((v) => (isList(value) ? [v] : v.split(",").map((x) => x.trim()))).map((v) => option(field, v)).filter((v): v is string => !!v))];
        case "person": {
          // Several people (#535): a list, or names separated by commas.
          const names = isMultiPerson(field) ? list.flatMap((v) => (isList(value) ? [v] : v.split(",").map((x) => x.trim()))) : list;
          const ids = names.map(member).filter((v): v is string => !!v);
          return isMultiPerson(field) ? personCell(field, ids) : ids[0];
        }
        case "relation": {
          if (!field.relationPage) return undefined;
          const titles = await relatedTitles(field.relationPage);
          const ids = [...new Set(list.map((v) => titles.get(lower(linkTitle(v)))).filter((v): v is string => !!v))];
          return field.parent ? ids.slice(0, 1) : ids.slice(0, 500);
        }
        case "aliases":
          return aliasList(isList(value) ? list : text.split(","));
        case "checklist":
          return list.slice(0, 100).map((v) => {
            const done = /^\[[xX]\]\s*/.test(v);
            return { text: v.replace(/^\[[ xX]?\]\s*/, "").slice(0, 500), done };
          });
        case "files":
          return undefined;
        case "text":
        case "url":
        case "email":
        case "phone":
          return text.slice(0, 10000) || undefined;
        default:
          return undefined;
      }
    };
    // Record ids first, so links between the imported files point to records.
    const update = (file: Parsed) => (options.updateExisting ? existing.get(file.path) : undefined);
    const rowIds = new Map(parsed.map((file) => [file.path, update(file)?.id || id()]));
    const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
    const uploaded = new Map<string, string>();
    // The files being written now; those recorded count as stored.
    let writing = 0;
    const resolver = (from: string) => async (href: string, kind: "link" | "image") => {
      if (/^(https?:|mailto:)/i.test(href)) return href;
      if (/^[a-z]+:/i.test(href) || href.startsWith("#")) return null;
      let target: string;
      try {
        target = posix.normalize(posix.join(posix.dirname(from), decodeURIComponent(href.split("#")[0])));
      } catch {
        return null;
      }
      const record = rowIds.get(target) || rowIds.get(`${target}.md`);
      if (record && kind === "link") return `/#page=${page.id}&row=${record}`;
      const data = entries.get(target);
      if (!data || /\.(md|markdown)$/i.test(target)) return null;
      if (uploaded.has(target)) return uploaded.get(target)!;
      const fid = id(),
        ext = target.split(".").pop()!.toLowerCase();
      writing += data.length;
      await enforceQuota(page.workspace_id, writing);
      await enforceUserStorage(user, writing);
      mkdirSync(dir, { recursive: true });
      writeFileSync(resolve(dir, fid), data);
      onTransactionRollback(() => unlinkSync(resolve(dir, fid)));
      await publishUpload(fid);
      await orm.insert(filesTable).values({
        id: fid,
        page_id: page.id,
        name: posix.basename(target).slice(0, 200),
        mime: mimeTypes.get(ext) || "application/octet-stream",
        size: data.length,
        created_by: user.id,
      });
      writing -= data.length;
      const url = `/api/files/${fid}`;
      uploaded.set(target, url);
      return url;
    };
    const start = Date.now();
    const created: string[] = [];
    const rows = await mapAsync(parsed, async (file) => {
      const cells = new Map<string, ImportedCell>([[titleField?.id || "title", file.title]]);
      for (const [key, value] of file.values) {
        const field = fieldFor(key);
        if (!field || field === titleField || computedTypes.includes(field.type) || field.type === "sprint") continue;
        const cell = await cellOf(field, value);
        if (cell !== undefined && !(Array.isArray(cell) && !cell.length && field.type !== "multiselect")) cells.set(field.id, cell);
      }
      return { file, cells: Object.fromEntries(cells) };
    });
    // Properties this person may not change (modules/record-access/field-access.ts).
    await assertFieldsWritable(user, page, next, new Set(rows.flatMap((r) => Object.keys(r.cells))));
    // New options and properties get colours in turn (#242).
    colorOptions(next, fields);
    if (JSON.stringify(next) !== raw.fields)
      await orm
        .update(databasesTable)
        .set({ fields: JSON.stringify(next), version: sql`${databasesTable.version} + 1` })
        .where(eq(databasesTable.page_id, page.id));
    await syncTagFieldOptions(page.workspace_id);
    let updated = 0;
    await forEachAsync(rows, async ({ file, cells }, i) => {
      const rid = rowIds.get(file.path)!;
      const html = file.body ? await markdownToHtmlAsync(file.body, resolver(file.path)) : "";
      // Round trip: the exported record gets the file's values and text.
      if (update(file)) {
        const before: Row["cells"] = JSON.parse((await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.id, rid)).limit(1))[0]!.cells);
        const merged = JSON.stringify({ ...before, ...cells });
        if (merged.length > 200000) throw new HttpError(413, `${file.path}: Datensatz zu groß.`);
        await orm
          .update(rowsTable)
          .set({ cells: merged, version: sql`${rowsTable.version} + 1`, updated_at: nowText(), updated_by: user.id })
          .where(eq(rowsTable.id, rid));
        await snapshotRow(user, page.id, rid);
        await replaceRowDocument(rid, html, user.id);
        updated++;
        return;
      }
      // An import: only properties the file does not carry get their default (#411).
      const document = html ? storedDocument(html) : null;
      const serialized = JSON.stringify(withDefaults(next, cells, { creator: user.id, mode: "missing" }));
      if (serialized.length > 200000) throw new HttpError(413, `${file.path}: Datensatz zu groß.`);
      await orm.insert(rowsTable).values({ id: rid, page_id: page.id, cells: serialized, position: start + i, created_by: user.id, updated_by: user.id, content: document?.html ?? "" });
      if (document) await orm.insert(rowDocumentsTable).values({ row_id: rid, ...document, generation: id() });
      created.push(rid);
    });
    await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, page.id));
    for (const rid of created) await rowCreated(user, page, rid);
    return {
      ...plan,
      created: created.length,
      updated,
      fieldsCreated: options.createMissing ? plan.missing.slice(0, 80).map((m) => m.name) : [],
      files: uploaded.size,
    };
  }, user);
}
