// The stored sheets of a notebook: outline, sheet order and meta,
// creating and placing sheets, and the paper/background readers of
// modules/notebooks/notebook-read.ts. Moved verbatim out of
// modules/notebooks/notebook.ts (which imports and re-exports them)
// so modules/notebooks/notebook-organize.ts can use them without
// loading the notebook commands that build on the organiser.
import type { NotebookBackground, NotebookSheet } from "@/modules/document-model/notebook-types";
export type { NotebookBackground, NotebookSheet } from "@/modules/document-model/notebook-types";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { orm } from "@/modules/platform/orm";
import { notebooksTable } from "@/modules/platform/db-schema/notebooks";
import { notebookSheetsTable } from "@/modules/platform/db-schema/notebook-sheets";
import { cleanPaper, DEFAULT_PAPER, SHEET_ID, type Paper, type PaperOverride } from "@/modules/shared/notebook-paper";
import { forEachAsync } from "@/modules/shared/each-async";
import { cleanLinks, cleanOutline, cleanTapes, cleanTitle, parseOutline, type NotebookLink, type OutlineEntry } from "./notebook-organize-model";
import { notebookPaper, notebookSheets, parseBackground } from "./notebook-read";

export { notebookPaper, notebookSheets, parseBackground };

// The table of contents, without entries of sheets that are gone.
export async function notebookOutline(pageId: string, sheets?: NotebookSheet[]): Promise<OutlineEntry[]> {
  const [notebook] = await orm.select({ outline: notebooksTable.outline }).from(notebooksTable).where(eq(notebooksTable.page_id, pageId)).limit(1);
  const stored = notebook?.outline;
  return parseOutline(stored, new Set((sheets ?? (await notebookSheets(pageId))).map((s) => s.id)));
}

// A sheet's title, bookmark, links and tapes as stored (copies, restores).
export async function writeSheetMeta(sheetId: string, meta: { title?: unknown; bookmark?: unknown; links?: unknown; tapes?: unknown }) {
  await orm
    .update(notebookSheetsTable)
    .set({ title: cleanTitle(meta.title), bookmark: meta.bookmark ? 1 : 0, links: JSON.stringify(cleanLinks(meta.links)), tapes: JSON.stringify(cleanTapes(meta.tapes)) })
    .where(eq(notebookSheetsTable.id, sheetId));
}

export async function insertSheet(pageId: string, paper: PaperOverride = {}, background: NotebookBackground | null = null, sheetId: string = id()) {
  await orm.insert(notebookSheetsTable).values({
    id: sheetId,
    page_id: pageId,
    position: 0,
    paper: JSON.stringify(cleanPaper(paper)),
    background: background ? JSON.stringify(background) : null,
    created_at: Date.now(),
  });
  return sheetId;
}
export async function writeOrder(pageId: string, ids: string[]) {
  await forEachAsync(
    ids,
    async (sheetId, index) =>
      await orm
        .update(notebookSheetsTable)
        .set({ position: index })
        .where(and(eq(notebookSheetsTable.id, sheetId), eq(notebookSheetsTable.page_id, pageId))),
  );
}
export const order = async (pageId: string) => (await notebookSheets(pageId)).map((s) => s.id);

// A new notebook with its first sheet (modules/workspaces/seed.ts createPage).
export async function createNotebook(pageId: string, paper: Partial<Paper> = {}) {
  await orm
    .insert(notebooksTable)
    .values({ page_id: pageId, paper: JSON.stringify({ ...DEFAULT_PAPER, ...cleanPaper(paper) }), updated_at: Date.now() })
    .onConflictDoNothing();
  const [sheet] = await orm.select({ one: sql`1` }).from(notebookSheetsTable).where(eq(notebookSheetsTable.page_id, pageId)).limit(1);
  if (!sheet) await insertSheet(pageId);
}

const sheetId = z.string().regex(SHEET_ID);
const after = sheetId.nullable().optional();

// Where new sheets go: after a sheet, before the first one, or at the end.
export type SheetPlace = { after: string } | "start" | "end";
export function sheetPlace(b: Parameters<CommandRunner>[1]): SheetPlace {
  if (b.at === "start") return "start";
  const previous = after.parse(b.after ?? null) ?? null;
  return previous ? { after: previous } : "end";
}
// `ids` with the new sheets `created` (in their order) at `place`; an
// unknown sheet to follow puts them at the end.
export function placeSheets(ids: string[], created: string[], place: SheetPlace): string[] {
  const fresh = new Set(created);
  const list = ids.filter((x) => !fresh.has(x));
  const index = place === "start" ? 0 : place === "end" ? list.length : list.indexOf(place.after) + 1 || list.length;
  return [...list.slice(0, index), ...created, ...list.slice(index)];
}

// Links and contents entries of copied sheets: to the copies; links to
// sheets that were not copied go.
export const remapLinks = (links: NotebookLink[] | undefined, sheets: Map<string, string>) =>
  (links || []).flatMap((link) => ("sheet" in link.target ? (sheets.has(link.target.sheet) ? [{ ...link, target: { sheet: sheets.get(link.target.sheet)! } }] : []) : [link]));
export const remapOutline = (outline: OutlineEntry[], sheets: Map<string, string>) =>
  cleanOutline(outline.flatMap((entry) => (sheets.has(entry.sheet) ? [{ ...entry, sheet: sheets.get(entry.sheet)! }] : [])));
export async function writeOutline(pageId: string, outline: OutlineEntry[]) {
  await orm.update(notebooksTable).set({ outline: JSON.stringify(cleanOutline(outline)) }).where(eq(notebooksTable.page_id, pageId));
}
// Paper with its own template's file swapped for the copy's (none: the
// template's picture is left out, the lines underneath show).
export function withPaperFiles<T extends PaperOverride>(paper: T, files: Map<string, string>): T {
  if (!paper.image?.file) return paper;
  const file = files.get(paper.image.file) ?? files.get(paper.image.file.toLowerCase());
  const next = { ...paper };
  if (file) next.image = { ...paper.image, file };
  else delete next.image;
  return next;
}
