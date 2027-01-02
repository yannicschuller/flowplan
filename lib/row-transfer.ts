// Copying or moving records into another database of the workspace.
// Properties are matched by name (and the first property, the title, always
// with the title); values are converted where the types fit (text ↔ e-mail,
// select ↔ multi-select, number → text …), missing choices are added to the
// target, and properties the target lacks can be created. A copy gets new
// records with their content and files; a move keeps the record itself –
// content, comments, versions, time and Git links travel with it – and
// gives it a number in the new database. Its sub-pages go along (#231).
import { PAGE_FILE } from "./page-file";
import { requireTakeOut } from "./private-spaces";
import { revokeRecordSharesOfRow } from "./record-share";
import { moveRecordSubPages } from "./record-pages";
import { escapeInline, isFormattedText, toPlain } from "./inline-markdown";
import { isTagField, syncTagFieldOptions, tagCells } from "./tag-fields";
import { assertFieldsWritable, hiddenFieldsFor } from "./field-access";
import { aliasList } from "./aliases";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { all, id, one, run, nowText, lockFor } from "./db";
import { HttpError } from "./auth";
import { requirePage } from "./permissions";
import { assertRowAccess } from "./row-access";
import { requireUnlocked } from "./journal-extras";
import { moveRecordValues } from "./record-value-node";
import { ensureRowDocument, replaceRowDocument, snapshotRow } from "./row-documents";
import { escaped } from "./document-server";
import { hiddenFileIds } from "./row-files";
import { maintainRowOrders } from "./row-order-server";
import { ROWS_BULK_MAX } from "./bulk-limits";
import { rowCreated } from "./automations";
import { cellText } from "./cell-text";
import { readNumber } from "./table-database";
import type { Field, Identity, Page, Row } from "./types";
import { filterAsync, mapAsync } from "./each-async";
import { colorOptions, hasOwnOptions, optionColor } from "./option-colors";
import { foldSectionName } from "./option-sections";
import { localUpload, publishUpload } from "./storage";
import { quotaCheckpoint } from "./instance-ops";

const input = z.object({
  rowIds: z.array(z.uuid()).min(1).max(ROWS_BULK_MAX),
  targetPageId: z.uuid(),
  mode: z.enum(["copy", "move"]),
  // Create properties the target does not have yet (same name and type).
  addMissing: z.boolean().default(true),
});

const NOT_COPIED = new Set<Field["type"]>(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "sprint", "last_contact", "next_step", "button"]);
const TEXTLIKE = new Set<Field["type"]>(["text", "url", "email", "phone"]);
const fieldsOf = async (pageId: string) => JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))!.fields) as Field[];
const dataDir = () => resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
const FILE_URL = /\/api\/files\/([0-9a-f-]{36})/gi;

// Where a source property goes in the target (or null).
function match(source: Field, target: Field[], isTitle: boolean) {
  if (isTitle) return target[0];
  const same = target.filter((f) => f.name.trim().toLowerCase() === source.name.trim().toLowerCase() && !NOT_COPIED.has(f.type) && !f.parent);
  return same.find((f) => f.type === source.type) || same.find((f) => compatible(source.type, f.type)) || null;
}
function compatible(from: Field["type"], to: Field["type"]) {
  if (from === to) return true;
  if (to === "text") return TEXTLIKE.has(from) || ["number", "select", "multiselect", "date", "checkbox", "aliases"].includes(from);
  if (to === "aliases") return from === "text" || from === "multiselect";
  if (TEXTLIKE.has(from) && TEXTLIKE.has(to)) return false;
  if ((from === "select" && to === "multiselect") || (from === "multiselect" && to === "select")) return true;
  if (from === "text" && to === "number") return true;
  return false;
}
// The value for the target property; options missing there are collected.
// `formatted`: whether source and target are formatted text (#126) – the
// text carries over, its formatting only between formatted properties.
function convert(value: unknown, from: Field, to: Field, addOption: (f: Field, o: string, from: Field) => void, formatted = { from: false, to: false }): unknown {
  if (value === undefined || value === null || value === "") return undefined;
  if (formatted.from && formatted.to) return value;
  if (formatted.from && typeof value === "string") value = toPlain(value);
  if (formatted.to) {
    const text = from.type === "checkbox" ? (value ? "✓" : "") : cellText(value);
    return text ? escapeInline(text) : undefined;
  }
  const options = (list: string[]) => list.forEach((o) => !to.options?.includes(o) && addOption(to, o, from));
  switch (to.type) {
    case "select": {
      const v = Array.isArray(value) ? String(value[0] ?? "") : String(value);
      if (!v) return undefined;
      options([v]);
      return v;
    }
    case "multiselect": {
      const list = (Array.isArray(value) ? value : [value]).map(String).filter(Boolean);
      // Tag-backed: the workspace's tags, created where allowed (tagCells).
      if (!isTagField(to)) options(list);
      return list;
    }
    case "aliases":
      return aliasList(value);
    case "text":
      return from.type === "checkbox" ? (value ? "✓" : "") : cellText(value);
    case "number": {
      const n = typeof value === "number" ? value : readNumber(String(value));
      return n !== null && Number.isFinite(n) ? n : undefined;
    }
    case "relation":
      // Same target database only; parents of subtasks do not carry over.
      return from.relationPage === to.relationPage && !from.parent && !to.parent && Array.isArray(value) ? value : undefined;
    default:
      return value;
  }
}

// What a property of the target cannot hold: text in a number property, the
// further choices of a multi-select in a single one.
function leftOver(value: unknown, from: Field, to: Field, converted: unknown, formatted: boolean) {
  if (to.type === "number" && from.type !== "number" && converted === undefined)
    return cellText(formatted && typeof value === "string" ? toPlain(value) : value).trim();
  if (to.type === "select" && Array.isArray(value)) return cellText(value.slice(1)).trim();
  return "";
}
// An empty text gives way to them.
const withRest = (html: string, rest: string) => (rest && /^(<p>(<br\s*\/?>)?<\/p>)*$/.test(html.trim()) ? rest : html + rest);
// Properties not everyone may read: their values never go into the text.
const restricted = (f: Field) => !!f.access?.read && f.access.read !== "all";

async function nextNumber(pageId: string) {
  await run(
    "INSERT INTO row_counters(page_id,last) VALUES(?,(SELECT COALESCE(MAX(number),0) FROM rows WHERE page_id=?)) ON CONFLICT(page_id) DO NOTHING",
    pageId,
    pageId,
  );
  await run("UPDATE row_counters SET last=last+1 WHERE page_id=?", pageId);
  return (await one<{ last: number }>("SELECT last FROM row_counters WHERE page_id=?", pageId))!.last;
}

// Duplicates a file of the source database for the target (a copy must not
// depend on the source's permissions). Only the source's files (linked ones included) that the
// caller may see and that are not in the trash are copied; any other
// reference (another database or workspace, a private record, the trash)
// stays as it is and keeps the original file's permissions. Without the local
// file the reference stays too.
async function copyFile(fileId: string, source: Page, hidden: Set<string>, target: Page, userId: string) {
  if (hidden.has(fileId)) return fileId;
  const file = await one<{ id: string; name: string; mime: string; size: number }>(
    `SELECT id,name,mime,size FROM files WHERE id=? AND ${PAGE_FILE} AND deleted_at IS NULL`,
    fileId,
    source.id,
    source.id,
  );
  // Through the storage layer: the source may live only in the bucket.
  const from = file ? await localUpload(fileId) : null;
  if (!file || !from || !existsSync(from)) return fileId;
  const fresh = id();
  mkdirSync(dataDir(), { recursive: true });
  copyFileSync(from, resolve(dataDir(), fresh));
  await publishUpload(fresh);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fresh, target.id, file.name, file.mime, file.size, userId);
  return fresh;
}

export async function transferRows(user: Identity, sourcePageId: string, raw: unknown) {
  // Up to ROWS_BULK_MAX records in one go (#675), with a message that says so.
  const rowIds = (raw as { rowIds?: unknown } | null)?.rowIds;
  if (Array.isArray(rowIds) && rowIds.length > ROWS_BULK_MAX) throw new HttpError(400, "Höchstens 500 Einträge auf einmal.");
  const b = input.parse(raw);
  const source = await requirePage(user, sourcePageId, b.mode === "move");
  const target = await requirePage(user, b.targetPageId, true);
  if (source.kind !== "database" || target.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  if (source.id === target.id) throw new HttpError(400, "Bitte eine andere Datenbank wählen.");
  if (source.workspace_id !== target.workspace_id) throw new HttpError(400, "Nur innerhalb eines Arbeitsbereichs.");
  // Neither side may be behind a journal PIN the person has not entered.
  await requireUnlocked(user, source);
  await requireUnlocked(user, target);
  if (target.locked || (b.mode === "move" && source.locked)) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  if (b.mode === "move") await requireTakeOut(user, source.space_id as string, target.space_id as string);
  const sourceFields = await fieldsOf(source.id);
  const targetFields = await fieldsOf(target.id);
  const targetBefore = structuredClone(targetFields);
  // Properties the target lacks, created on request.
  const created: string[] = [];
  const mapping = new Map<string, Field>();
  // Properties hidden from this person are not copied; moving would lose
  // them, so it is refused (lib/field-access.ts).
  const hidden = await hiddenFieldsFor(user, source, sourceFields);
  if (hidden.size && b.mode === "move")
    throw new HttpError(403, "Diese Einträge haben Eigenschaften, die du nicht sehen darfst.");
  sourceFields.forEach((f, i) => {
    if (NOT_COPIED.has(f.type) || f.parent || hidden.has(f.id)) return;
    let to = match(f, targetFields, i === 0);
    if (!to && b.addMissing && !["relation", "time"].includes(f.type) && targetFields.length < 80) {
      to = { id: `t${id().slice(0, 7)}`, name: f.name, type: f.type, ...(f.options ? { options: [...f.options] } : {}), ...(isTagField(f) ? { tagOptions: true } : {}), ...(f.optionColors ? { optionColors: { ...f.optionColors } } : {}), ...(f.optionSections ? { optionSections: structuredClone(f.optionSections) } : {}), ...(f.format ? { format: f.format } : {}), ...(f.decimals !== undefined ? { decimals: f.decimals } : {}), ...(f.unit ? { unit: f.unit } : {}) };
      targetFields.push(to);
      // A copy looks like its source: its options count as known (#242).
      targetBefore.push(structuredClone(to));
      created.push(f.name);
    }
    if (to) mapping.set(f.id, to);
  });
  await assertFieldsWritable(
    user,
    target,
    targetFields,
    [...mapping.values()].map((f) => f.id),
  );
  let optionsAdded = false;
  const addOption = (f: Field, o: string, from: Field) => {
    f.options = [...(f.options || []), o].slice(0, 100);
    // The option keeps its colour from the source (#242); otherwise
    // colorOptions gives it the next one.
    const color = optionColor(from, o);
    if (color && hasOwnOptions(f)) f.optionColors = { ...f.optionColors, [o]: color };
    // …and goes into the section of the same name there (#2144).
    const section = from.optionSections?.find((s) => s.options.includes(o));
    const there = section && f.optionSections?.find((s) => foldSectionName(s.name) === foldSectionName(section.name));
    if (there) f.optionSections = f.optionSections!.map((s) => (s === there ? { ...s, options: [...s.options, o] } : s));
    optionsAdded = true;
  };
  const rows = await mapAsync(b.rowIds, async (rid) => {
    const row = await one<Row & { cells: string }>("SELECT * FROM rows WHERE id=? AND page_id=?", rid, source.id);
    if (!row) throw new HttpError(404, "Eintrag nicht gefunden.");
    await assertRowAccess(user, source, row, b.mode === "move");
    return row;
  });
  // Copied files count against the workspace's quota, like a page copy's (the
  // person's storage: with the command, lib/api.ts).
  const quota = b.mode === "copy" ? await quotaCheckpoint(target.workspace_id) : null;
  const results: string[] = [];
  // Values a property of the target cannot hold ("viel" in a number): kept
  // at the end of the record's text (`kept`). Those of a restricted property
  // are left out, and said (`unread`).
  let unread = 0;
  let kept = 0;
  await lockFor(`row-positions:${target.id}`);
  let position = ((await one<{ p: number }>("SELECT COALESCE(MAX(position),0) p FROM rows WHERE page_id=?", target.id))?.p || 0) + 1;
  let hiddenFiles: Set<string> | undefined;
  for (const row of rows) {
    let cells: Record<string, unknown> = {};
    let rest = "";
    const old = JSON.parse(row.cells as unknown as string) as Record<string, unknown>;
    for (const [fid, to] of mapping) {
      const from = sourceFields.find((f) => f.id === fid)!;
      const formatted = isFormattedText(from, sourceFields);
      const value = convert(old[fid], from, to, addOption, { from: formatted, to: isFormattedText(to, targetFields) });
      if (value !== undefined) cells[to.id] = value;
      const left = leftOver(old[fid], from, to, value, formatted);
      if (!left) continue;
      if (restricted(from) || restricted(to)) unread++;
      else {
        kept++;
        rest += `<p><strong>${escaped(from.name)}:</strong> ${escaped(left).replaceAll("\n", "<br>")}</p>`;
      }
    }
    // Tag-backed properties: missing tags created where allowed (#79).
    cells = await tagCells(user, target, targetFields, cells, false);
    const html = rest
      ? (await ensureRowDocument(row)).html
      : String((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", row.id))?.html ?? row.content ?? "");
    // Its own values in the text (#2006) follow it to the property there;
    // one the target does not have stays the original's.
    const ownValues = (rowId: string) => moveRecordValues(html, row.id, { pageId: target.id, rowId }, (fid) => mapping.get(fid)?.id ?? null);
    const fileIds = new Set([...JSON.stringify(cells).matchAll(FILE_URL), ...html.matchAll(FILE_URL)].map((m) => m[1].toLowerCase()));
    if (b.mode === "copy") {
      // New files for the copy, and the references changed accordingly.
      const swap = new Map(await mapAsync([...fileIds], async (f) => [f, await copyFile(f, source, hiddenFiles ??= await hiddenFileIds(user, source), target, user.id)]));
      const rewrite = (text: string) => text.replace(FILE_URL, (all, f: string) => `/api/files/${swap.get(f.toLowerCase()) || f}`);
      const rid = id();
      await run(
        "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,content,icon,cover,recurrence,access) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        rid,
        target.id,
        rewrite(JSON.stringify(cells)),
        position++,
        user.id,
        user.id,
        rewrite(ownValues(rid)),
        row.icon || "",
        row.cover || "",
        row.recurrence || "",
        // A private record stays one, for the same people – as in every other copy.
        row.access || "inherit",
      );
      await run(
        "INSERT INTO row_grants(row_id,user_id,group_id,role) SELECT ?,user_id,group_id,role FROM row_grants WHERE row_id=?",
        rid,
        row.id,
      );
      if (html || rest) await replaceRowDocument(rid, withRest(rewrite(ownValues(rid)), rest), user.id);
      results.push(rid);
    } else {
      // Links and the publication of the record end with the move (#231).
      await revokeRecordSharesOfRow(row.id);
      await run(
        "UPDATE rows SET page_id=?,cells=?,position=?,number=?,version=version+1,updated_by=?,updated_at=? WHERE id=?",
        target.id,
        JSON.stringify(cells),
        position++,
        await nextNumber(target.id),
        user.id, nowText(),
        row.id,
      );
      const own = ownValues(row.id);
      if (rest || own !== html) {
        // The text without them stays a version.
        if (rest) await snapshotRow(user, target.id, row.id);
        await replaceRowDocument(row.id, withRest(own, rest), user.id);
      }
      // Its sub-pages (#231) stay below it, in the target database.
      await moveRecordSubPages(user, source, target, row.id);
      // Everything that belongs to the record moves along.
      for (const table of ["comments", "notifications", "shared_comments", "inline_threads", "row_favorites", "time_entries", "git_links", "tickets", "doc_tasks", "record_entries"])
        await run(`UPDATE ${table} SET page_id=? WHERE row_id=? AND page_id=?`, target.id, row.id, source.id);
      // Time entries follow their property, if it was carried over.
      for (const [fid, to] of mapping) await run("UPDATE time_entries SET field_id=? WHERE row_id=? AND field_id=?", to.id, row.id, fid);
      for (const table of ["date_reminders", "editor_presence", "row_status_log"]) await run(`DELETE FROM ${table} WHERE row_id=? AND page_id=?`, row.id, source.id);
      // Only files the person may see move along; a reference to a hidden
      // record's file stays behind and keeps that file's permissions.
      const hiddenNow = (hiddenFiles ??= await hiddenFileIds(user, source));
      const movable = [...fileIds].filter((f) => !hiddenNow.has(f));
      if (movable.length) await run(`UPDATE files SET page_id=? WHERE page_id=? AND id IN (${movable.map(() => "?").join(",")})`, target.id, source.id, ...movable);
      results.push(row.id);
    }
  }
  await quota?.();
  if (created.length || optionsAdded) colorOptions(targetFields, targetBefore);
  if (created.length || optionsAdded)
    await run("UPDATE databases SET fields=?,version=version+1 WHERE page_id=?", JSON.stringify(targetFields), target.id);
  if (targetFields.some(isTagField)) await syncTagFieldOptions(target.workspace_id);
  await run("UPDATE pages SET updated_at=? WHERE id IN (?,?)", nowText(), source.id, target.id);
  await maintainRowOrders(target.id);
  if (b.mode === "move") await maintainRowOrders(source.id);
  for (const rid of results) await rowCreated(user, target, rid);
  return { ids: results, created, target: target.id, count: results.length, unread, kept };
}

// Databases a person can move or copy records into (same workspace).
export async function transferTargets(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId);
  return await filterAsync(await all<{ id: string; title: string; icon: string }>(
    "SELECT id,title,icon FROM pages WHERE workspace_id=? AND kind='database' AND deleted_at IS NULL AND id!=? ORDER BY title",
    page.workspace_id,
    page.id,
  ), async (p) => {
    try {
      await requirePage(user, p.id, true);
      return true;
    } catch {
      return false;
    }
  });
}
