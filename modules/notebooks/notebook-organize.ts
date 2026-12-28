// Organising a notebook (the page overview, modules/notebooks/ui): titles
// and bookmarks of sheets, links on sheets, the table of contents, several
// sheets at once (duplicate, delete into the notebook's trash, restore) and
// sheets copied or moved into another notebook. Data model and pure helpers:
// modules/notebooks/notebook-organize-model.ts; the commands: modules/api/api.ts → notebookCommand
// (modules/notebooks/notebook.ts), the transfer through transferSheets.
//
//   notebook_sheets.title / .bookmark / .links    per sheet
//   notebook_sheets.tapes                          tape strips (#814)
//   notebooks.outline                              the table of contents
//   notebook_sheet_trash(id, page_id, position, sheet, deleted_by, deleted_at)
//     sheet: JSON {id, paper, background, title, bookmark, links, tapes, ink, recognized}
//     – a deleted sheet with its ink, restorable for TRASH_DAYS days (its
//     ink versions go with the deletion).
import { parsedJson } from "@/modules/shared/json-value";
import { copyFileSync, mkdirSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { and, count as countRows, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { id, inTransaction, onTransactionRollback, all } from "@/modules/platform/db";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { usersTable } from "@/modules/platform/db-schema/users";
import { notebooksTable } from "@/modules/platform/db-schema/notebooks";
import { notebookSheetsTable } from "@/modules/platform/db-schema/notebook-sheets";
import { notebookSheetTrashTable } from "@/modules/platform/db-schema/notebook-sheet-trash";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { quotaCheckpoint } from "@/modules/instance/workspace-quota";
import { copyPageInk, deleteSurface, pageInkDocs, writeSurface } from "./page-ink-store";
import { emptyInk, inkFiles, parseInk, serializeInk, type InkDoc } from "@/modules/shared/ink/model";
import { cleanRecognizedText } from "@/modules/shared/ink/recognized";
import { cleanPaper, effectivePaper, MAX_SHEETS, type PaperOverride } from "@/modules/shared/notebook-paper";
import {
  cleanLinks,
  cleanOutline,
  cleanTitle,
  OUTLINE_TITLE_MAX,
  outlineInsert,
  cleanTapes,
  MAX_TAPES,
  parseLinks,
  parseTapes,
  TRASH_DAYS,
} from "./notebook-organize-model";
import {
  createNotebook,
  insertSheet,
  notebookOutline,
  notebookPaper,
  notebookSheets,
  order,
  parseBackground,
  placeSheets,
  remapLinks,
  remapOutline,
  sheetPlace,
  writeOrder,
  writeOutline,
  withPaperFiles,
  writeSheetMeta,
  type NotebookBackground,
} from "./notebook-sheet-store";
import type { Identity, Page } from "@/modules/shared/types";
import { localUpload, publishUpload } from "@/modules/platform/storage";

export const ORGANIZE_ACTIONS = new Set([
  "notebook.sheet.meta",
  "notebook.sheet.links",
  "notebook.sheet.tapes",
  "notebook.outline",
  "notebook.outline.add",
  "notebook.sheets.duplicate",
  "notebook.sheets.delete",
  "notebook.trash.restore",
]);

const sheetId = z.string().regex(/^[\w-]{1,40}$/);
const sheetIds = z.array(sheetId).min(1).max(MAX_SHEETS);
const DAY = 24 * 60 * 60 * 1000;

async function requireSheets(pageId: string, ids: string[]) {
  const known = new Set(await order(pageId));
  const unique = [...new Set(ids)];
  if (unique.some((sid) => !known.has(sid))) throw new HttpError(404, "Blatt nicht gefunden.");
  return unique;
}
async function room(pageId: string, count: number) {
  const n = (await orm.select({ n: countRows() }).from(notebookSheetsTable).where(eq(notebookSheetsTable.page_id, pageId)))[0]?.n ?? 0;
  if (n + count > MAX_SHEETS) throw new HttpError(413, `Ein Notizbuch hat höchstens ${MAX_SHEETS} Blätter.`);
}
const sheetRows = async (pageId: string) =>
  await orm
    .select({
      id: notebookSheetsTable.id,
      position: notebookSheetsTable.position,
      paper: notebookSheetsTable.paper,
      background: notebookSheetsTable.background,
      title: notebookSheetsTable.title,
      bookmark: notebookSheetsTable.bookmark,
      links: notebookSheetsTable.links,
      tapes: notebookSheetsTable.tapes,
    })
    .from(notebookSheetsTable)
    .where(eq(notebookSheetsTable.page_id, pageId))
    .orderBy(notebookSheetsTable.position, notebookSheetsTable.created_at);
// A sheet of a notebook, by id.
const sheetIn = (pageId: string, sid: string) => and(eq(notebookSheetsTable.id, sid), eq(notebookSheetsTable.page_id, pageId));
const parsePaper = (value: string | null) => {
  try {
    return cleanPaper(JSON.parse(value || "{}"));
  } catch {
    return {};
  }
};
const inkAnswer = async (pageId: string, ids: string[]) => {
  const inks = await pageInkDocs(pageId);
  return Object.fromEntries(ids.map((sid) => [sid, { doc: inks.get(sid)?.doc ?? emptyInk(), version: inks.get(sid)?.version ?? 0 }]));
};

// ---- Trash ----

// Deleted sheets older than TRASH_DAYS go for good.
export async function purgeSheetTrash(pageId: string, now = Date.now()) {
  await orm
    .delete(notebookSheetTrashTable)
    .where(and(eq(notebookSheetTrashTable.page_id, pageId), lt(notebookSheetTrashTable.deleted_at, now - TRASH_DAYS * DAY)));
}
// Moves sheets into the notebook's trash, with their ink; at least one
// sheet stays. Answers the trash entries (for undo).
export async function trashSheets(user: Identity, page: Page, ids: string[], now = Date.now()): Promise<string[]> {
  const wanted = await requireSheets(page.id, ids);
  const rows = await sheetRows(page.id);
  if (rows.length - wanted.length < 1) throw new HttpError(400, "Ein Notizbuch braucht mindestens ein Blatt.");
  await purgeSheetTrash(page.id, now);
  const inks = await pageInkDocs(page.id);
  const trashed: string[] = [];
  const index = new Map(rows.map((r, i) => [r.id, i]));
  for (const sid of wanted) {
    const row = rows[index.get(sid)!];
    const ink = inks.get(sid);
    const tid = id();
    await orm.insert(notebookSheetTrashTable).values({
      id: tid,
      page_id: page.id,
      position: index.get(sid)!,
      sheet: JSON.stringify({
        id: sid,
        paper: parsePaper(row.paper),
        background: parseBackground(row.background),
        title: row.title || "",
        bookmark: !!row.bookmark,
        links: parseLinks(row.links),
        tapes: parseTapes(row.tapes),
        ...(!!ink?.doc.pages[sid]?.length && { ink: serializeInk(ink.doc) }),
        ...(!!ink?.recognized && { recognized: ink.recognized }),
      }),
      deleted_by: user.id,
      deleted_at: now,
    });
    await orm.delete(notebookSheetsTable).where(sheetIn(page.id, sid));
    await deleteSurface(page.id, sid);
    trashed.push(tid);
  }
  await writeOrder(page.id, await order(page.id));
  return trashed;
}
const trashSchema = z.object({
  id: sheetId,
  paper: parsedJson.optional(),
  background: z.unknown().optional(),
  title: z.string().optional(),
  bookmark: z.boolean().optional(),
  links: z.unknown().optional(),
  tapes: z.unknown().optional(),
  ink: z.string().optional(),
  recognized: z.string().optional(),
});
type TrashRow = { id: string; position: number; sheet: string; deleted_by: string | null; deleted_at: number };
const TRASH_COLUMNS = {
  id: notebookSheetTrashTable.id,
  position: notebookSheetTrashTable.position,
  sheet: notebookSheetTrashTable.sheet,
  deleted_by: notebookSheetTrashTable.deleted_by,
  deleted_at: notebookSheetTrashTable.deleted_at,
};
const readTrash = (row: TrashRow) => {
  try {
    const parsed = trashSchema.safeParse(JSON.parse(row.sheet));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};
// Restores sheets from the trash at their former place (with their ink;
// under their former id while it is free, so links and contents entries
// to them work again).
export async function restoreSheets(user: Identity, page: Page, trashIds: string[]) {
  const rows = (
    await orm.select(TRASH_COLUMNS).from(notebookSheetTrashTable).where(eq(notebookSheetTrashTable.page_id, page.id)).orderBy(notebookSheetTrashTable.position)
  ).filter((r) => trashIds.includes(r.id));
  if (!rows.length) throw new HttpError(404, "Das Blatt ist nicht mehr im Papierkorb.");
  await room(page.id, rows.length);
  let ids = await order(page.id);
  const created: string[] = [];
  for (const row of rows) {
    const data = readTrash(row);
    await orm.delete(notebookSheetTrashTable).where(eq(notebookSheetTrashTable.id, row.id));
    if (!data) continue;
    const [taken] = await orm.select({ one: sql`1` }).from(notebookSheetsTable).where(eq(notebookSheetsTable.id, data.id)).limit(1);
    const background = parseBackground(data.background ? JSON.stringify(data.background) : null);
    const sid = await insertSheet(page.id, cleanPaper(data.paper), background, taken ? id() : data.id);
    await writeSheetMeta(sid, { title: data.title, bookmark: data.bookmark, links: data.links, tapes: data.tapes });
    if (data.ink) {
      const items = parseInk(data.ink).pages[data.id] || [];
      if (items.length) await writeSurface(page.id, sid, { ...emptyInk(), pages: { [sid]: items } }, cleanRecognizedText(data.recognized), user.id);
    }
    ids = ids.filter((x) => x !== sid);
    ids.splice(Math.min(row.position, ids.length), 0, sid);
    created.push(sid);
  }
  await writeOrder(page.id, ids);
  return { created, ink: await inkAnswer(page.id, created) };
}
// The trash of a notebook, newest first (GET /api/pages/{id}/notebook?part=trash).
export async function sheetTrash(page: Page) {
  await purgeSheetTrash(page.id);
  const rows = await orm
    .select({ ...TRASH_COLUMNS, name: usersTable.name })
    .from(notebookSheetTrashTable)
    .leftJoin(usersTable, eq(usersTable.id, notebookSheetTrashTable.deleted_by))
    .where(eq(notebookSheetTrashTable.page_id, page.id))
    .orderBy(desc(notebookSheetTrashTable.deleted_at))
    .limit(200);
  return rows.flatMap((row) => {
    const data = readTrash(row);
    if (!data) return [];
    // The ink for a preview, while it is small.
    const ink: InkDoc | null = data.ink && data.ink.length < 300_000 ? parseInk(data.ink) : null;
    return [
      {
        id: row.id,
        sheet: data.id,
        position: row.position,
        deletedAt: row.deleted_at,
        deletedBy: row.name,
        title: cleanTitle(data.title),
        paper: cleanPaper(data.paper),
        background: parseBackground(data.background ? JSON.stringify(data.background) : null),
        ink,
      },
    ];
  });
}

// ---- Commands on one notebook ----

export type OrganizeResult = {
  created?: string[];
  ink?: Awaited<ReturnType<typeof inkAnswer>>;
  trashed?: string[];
  entry?: string;
  tapes?: ReturnType<typeof cleanTapes>;
};
export async function organizeCommand(user: Identity, page: Page, action: string, b: Parameters<CommandRunner>[1]): Promise<OrganizeResult> {
  switch (action) {
    case "notebook.sheet.meta": {
      // Title (one sheet) and bookmark (any number of sheets).
      const ids = await requireSheets(page.id, sheetIds.parse(b.sheetIds));
      if (b.title !== undefined) {
        if (ids.length !== 1) throw new HttpError(400, "Ein Titel gehört zu einem Blatt.");
        await orm
          .update(notebookSheetsTable)
          .set({ title: cleanTitle(z.string().max(1000).parse(b.title)) })
          .where(sheetIn(page.id, ids[0]));
      }
      if (b.bookmark !== undefined) {
        const on = z.boolean().parse(b.bookmark);
        for (const sid of ids) await orm.update(notebookSheetsTable).set({ bookmark: on ? 1 : 0 }).where(sheetIn(page.id, sid));
      }
      return {};
    }
    case "notebook.sheet.links": {
      const [sid] = await requireSheets(page.id, [sheetId.parse(b.sheetId)]);
      const links = cleanLinks(z.array(z.unknown()).max(500).parse(b.links), new Set(await order(page.id)));
      await orm.update(notebookSheetsTable).set({ links: JSON.stringify(links) }).where(sheetIn(page.id, sid));
      return {};
    }
    case "notebook.sheet.tapes": {
      // The tape strips of a sheet (#814): all of them at once.
      const [sid] = await requireSheets(page.id, [sheetId.parse(b.sheetId)]);
      const tapes = cleanTapes(z.array(z.unknown()).max(MAX_TAPES * 2).parse(b.tapes));
      await orm.update(notebookSheetsTable).set({ tapes: JSON.stringify(tapes) }).where(sheetIn(page.id, sid));
      return { tapes };
    }
    case "notebook.outline": {
      // The whole table of contents (reorder, rename, levels, remove).
      const outline = cleanOutline(z.array(z.unknown()).max(5000).parse(b.outline), new Set(await order(page.id)));
      await writeOutline(page.id, outline);
      return {};
    }
    case "notebook.outline.add": {
      // A heading (lasso "Als Überschrift ins Inhaltsverzeichnis") or a
      // chapter ("Seite als Kapitel markieren"), placed in sheet order.
      const [sid] = await requireSheets(page.id, [sheetId.parse(b.sheetId)]);
      const title = cleanTitle(z.string().max(5000).parse(b.title), OUTLINE_TITLE_MAX);
      if (!title) throw new HttpError(400, "Bitte einen Titel angeben.");
      const y = z.number().finite().min(0).max(20000).optional().parse(b.y ?? undefined);
      const level = z.number().int().min(0).max(2).default(0).parse(b.level ?? undefined);
      const sheets = await notebookSheets(page.id);
      const entry = { id: id(), sheet: sid, title, level, ...(y !== undefined && { y }) };
      await writeOutline(page.id, outlineInsert(await notebookOutline(page.id, sheets), entry, sheets.map((s) => s.id)));
      return { entry: entry.id };
    }
    case "notebook.sheets.duplicate": {
      // Copies after the last of the sheets, in their order.
      const wanted = new Set(await requireSheets(page.id, sheetIds.parse(b.sheetIds)));
      const rows = (await sheetRows(page.id)).filter((r) => wanted.has(r.id));
      await room(page.id, rows.length);
      const copies = new Map<string, string>();
      for (const row of rows) {
        const sid = await insertSheet(page.id, parsePaper(row.paper), parseBackground(row.background));
        copies.set(row.id, sid);
      }
      for (const row of rows) await writeSheetMeta(copies.get(row.id)!, { title: row.title, bookmark: row.bookmark, links: parseLinks(row.links), tapes: parseTapes(row.tapes) });
      await copyPageInk(page.id, page.id, copies, user.id);
      const created = [...copies.values()];
      await writeOrder(page.id, placeSheets(await order(page.id), created, { after: rows[rows.length - 1].id }));
      return { created, ink: await inkAnswer(page.id, created) };
    }
    case "notebook.sheets.delete":
      return { trashed: await trashSheets(user, page, sheetIds.parse(b.sheetIds)) };
    case "notebook.trash.restore":
      return await restoreSheets(user, page, z.array(z.uuid()).min(1).max(MAX_SHEETS).parse(b.trashIds));
  }
  throw new HttpError(400, "Unbekannte Aktion.");
}

// ---- Into another notebook ----

// The pages of the workspace for the pickers of the overview: notebooks to
// copy or move sheets into (`writable`: the person may write there now)
// and pages a link may point to (GET /api/pages/{id}/notebook?part=peers).
export async function notebookPeers(user: Identity, page: Page) {
  // Raw: read as a Page (every column of pages, as the rest of the app reads it).
  const pages = await all<Page>(
    "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND synced=0 ORDER BY position LIMIT 5000",
    page.workspace_id,
  );
  const out: { id: string; title: string; kind: string; icon: string | null; parentId: string | null; writable: boolean }[] = [];
  for (const p of pages) {
    let readable: Page;
    try {
      readable = await requirePage(user, p.id);
    } catch {
      continue;
    }
    let writable = false;
    if (p.kind === "notebook" && p.id !== page.id && !p.locked && !(await isEncryptedPage(p)))
      try {
        await requirePage(user, p.id, true);
        await requireUnlocked(user, p);
        writable = true;
      } catch {}
    out.push({ id: readable.id, title: readable.title, kind: readable.kind, icon: readable.icon ?? null, parentId: readable.parent_id ?? null, writable });
  }
  return { pages: out };
}

// Copies of upload files on another page (PDF backgrounds, own paper
// templates, pictures), counted against
// the target workspace's quota; removed again if the transaction fails.
async function copyFilesTo(target: Page, fileIds: string[], user: Identity) {
  const map = new Map<string, string>();
  if (!fileIds.length) return map;
  const quota = await quotaCheckpoint(target.workspace_id);
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
  mkdirSync(dir, { recursive: true });
  for (const fid of fileIds) {
    const [file] = await orm
      .select({ id: filesTable.id, name: filesTable.name, mime: filesTable.mime, size: filesTable.size, width: filesTable.width, height: filesTable.height })
      .from(filesTable)
      .where(eq(filesTable.id, fid))
      .limit(1);
    if (!file) continue;
    const copy = id();
    // Through the storage layer: the source may live only in the bucket.
    const source = await localUpload(file.id);
    if (!source) continue;
    try {
      copyFileSync(source, resolve(dir, copy));
    } catch {
      continue;
    }
    if (inTransaction())
      onTransactionRollback(() => {
        try {
          unlinkSync(resolve(dir, copy));
        } catch {}
      });
    await publishUpload(copy);
    await orm
      .insert(filesTable)
      .values({ id: copy, page_id: target.id, name: file.name, mime: file.mime, size: file.size, created_by: user.id, width: file.width, height: file.height });
    map.set(fid, copy);
  }
  await quota();
  return map;
}

// "In anderes Notizbuch kopieren / verschieben": the sheets (with ink,
// paper, PDF background, title, bookmark, links among them, tapes) go into the
// notebook `targetPageId` at `after` / `at` (default: the end). Copying
// needs reading the source, moving writing it; the target needs writing,
// both no journal PIN still to enter and nothing encrypted. Links to sheets
// that do not come along and contents entries stay behind (moving: they go
// with the sheets' removal).
export async function transferSheets(user: Identity, b: Parameters<CommandRunner>[1]) {
  const mode = z.enum(["copy", "move"]).parse(b.mode);
  const source = await requirePage(user, z.uuid().parse(b.pageId), mode === "move");
  await requireUnlocked(user, source);
  const target = await requirePage(user, z.uuid().parse(b.targetPageId), true);
  await requireUnlocked(user, target);
  if (source.kind !== "notebook" || target.kind !== "notebook") throw new HttpError(400, "Kein Notizbuch.");
  if (source.id === target.id) throw new HttpError(400, "Das ist dasselbe Notizbuch.");
  if ((mode === "move" && source.locked) || target.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  if ((await isEncryptedPage(source)) || (await isEncryptedPage(target)))
    throw new HttpError(409, "In verschlüsselten Bereichen nicht möglich.");
  await createNotebook(target.id);
  const wanted = new Set(await requireSheets(source.id, sheetIds.parse(b.sheetIds)));
  const rows = (await sheetRows(source.id)).filter((r) => wanted.has(r.id));
  if (mode === "move" && (await order(source.id)).length - rows.length < 1) throw new HttpError(400, "Ein Notizbuch braucht mindestens ein Blatt.");
  await room(target.id, rows.length);
  const place = sheetPlace(b);
  if (place !== "start" && place !== "end" && !(await orm.select({ one: sql`1` }).from(notebookSheetsTable).where(sheetIn(target.id, place.after)).limit(1)).length)
    throw new HttpError(404, "Blatt nicht gefunden.");
  // The paper as it looks: the target's default may differ.
  const [fromPaper, toPaper] = [await notebookPaper(source.id), await notebookPaper(target.id)];
  const backgrounds = rows.map((r) => parseBackground(r.background));
  const looks = rows.map((row) => effectivePaper(fromPaper, parsePaper(row.paper)));
  // Files that come along as copies on the target page (its quota):
  // PDF backgrounds, own paper templates and pictures on the sheets.
  const inks = await pageInkDocs(source.id);
  const wantedFiles = new Set([
    ...backgrounds.flatMap((bg) => (bg ? [bg.file] : [])),
    ...looks.flatMap((paper) => (paper.image?.file ? [paper.image.file] : [])),
    ...rows.flatMap((row) => inkFiles(inks.get(row.id)?.doc.pages[row.id] || [])),
  ]);
  const sourceFiles = new Set((await orm.select({ id: filesTable.id }).from(filesTable).where(eq(filesTable.page_id, source.id))).map((f) => f.id.toLowerCase()));
  const files = await copyFilesTo(target, [...wantedFiles].filter((f) => sourceFiles.has(f.toLowerCase())), user);
  const copies = new Map<string, string>();
  for (const [i, row] of rows.entries()) {
    const own: PaperOverride = {};
    for (const key of ["template", "size", "orientation", "color"] as const) if (looks[i][key] !== toPaper[key]) Object.assign(own, { [key]: looks[i][key] });
    // An own template as the copy of its file (none could be made: the lines show).
    const image = withPaperFiles({ image: looks[i].image ?? null }, files).image ?? null;
    if (image || toPaper.image) own.image = image;
    const bg = backgrounds[i];
    const background: NotebookBackground | null = bg && files.get(bg.file) ? { ...bg, file: files.get(bg.file)! } : null;
    // A background that could not be copied becomes blank paper of its size.
    copies.set(row.id, await insertSheet(target.id, bg && !background ? { ...own, template: "blank" } : own, background));
  }
  for (const row of rows)
    await writeSheetMeta(copies.get(row.id)!, { title: row.title, bookmark: row.bookmark, links: remapLinks(parseLinks(row.links), copies), tapes: parseTapes(row.tapes) });
  // Pictures point to the copies of their files. Audio recordings stay with
  // the source notebook (moving too), so the copies lose their recording
  // marks (modules/notebooks/ink/audio-sync.ts): they show in full during playback there.
  await copyPageInk(source.id, target.id, copies, user.id, files, { dropRec: true });
  const created = [...copies.values()];
  await writeOrder(target.id, placeSheets(await order(target.id), created, place));
  // The contents entries of these sheets come along.
  const sourceSheets = await notebookSheets(source.id);
  const moved = remapOutline(await notebookOutline(source.id, sourceSheets), copies);
  if (moved.length) {
    const targetSheets = (await notebookSheets(target.id)).map((s) => s.id);
    let outline = await notebookOutline(target.id);
    for (const entry of moved) outline = outlineInsert(outline, { ...entry, id: id() }, targetSheets);
    await writeOutline(target.id, outline);
  }
  if (mode === "move") {
    for (const sid of copies.keys()) {
      await orm.delete(notebookSheetsTable).where(sheetIn(source.id, sid));
      await deleteSurface(source.id, sid);
    }
    await writeOrder(source.id, await order(source.id));
  }
  const now = Date.now();
  await orm
    .update(notebooksTable)
    .set({ updated_at: now })
    .where(inArray(notebooksTable.page_id, [source.id, target.id]));
  const sheets = await notebookSheets(source.id);
  return {
    target: { id: target.id, title: target.title },
    copied: created.length,
    paper: fromPaper,
    sheets,
    outline: await notebookOutline(source.id, sheets),
  };
}
