// What a notebook page stores, read back (modules/notebooks/notebook.ts):
// its default paper and its sheets as stored. Cut out of notebook.ts
// verbatim so the ink pictures (modules/notebooks/ink-pictures.ts) need no
// notebook commands.
import { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { notebooksTable } from "@/modules/platform/db-schema/notebooks";
import { notebookSheetsTable } from "@/modules/platform/db-schema/notebook-sheets";
import { cleanPaper, fullPaper, type Paper, type PaperOverride } from "@/modules/shared/notebook-paper";
import { parseLinks, parseTapes } from "./notebook-organize-model";
import type { NotebookBackground, NotebookSheet } from "@/modules/document-model/notebook-types";

export const backgroundSchema = z.object({
  file: z.uuid(),
  page: z.number().int().min(1).max(100000),
  width: z.number().finite().min(10).max(14400),
  height: z.number().finite().min(10).max(14400),
});
export function parseBackground(value: string | null | undefined): NotebookBackground | null {
  if (!value) return null;
  try {
    const parsed = backgroundSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export const parsePaper = (value: string | null | undefined): PaperOverride => {
  try {
    return cleanPaper(JSON.parse(value || "{}"));
  } catch {
    return {};
  }
};

export async function notebookPaper(pageId: string): Promise<Paper> {
  const [notebook] = await orm.select({ paper: notebooksTable.paper }).from(notebooksTable).where(eq(notebooksTable.page_id, pageId)).limit(1);
  return fullPaper(JSON.parse(notebook?.paper || "{}"));
}
// The columns of a sheet as stored.
export const SHEET_COLUMNS = {
  id: notebookSheetsTable.id,
  position: notebookSheetsTable.position,
  paper: notebookSheetsTable.paper,
  background: notebookSheetsTable.background,
  title: notebookSheetsTable.title,
  bookmark: notebookSheetsTable.bookmark,
  links: notebookSheetsTable.links,
  tapes: notebookSheetsTable.tapes,
};
export async function notebookSheets(pageId: string): Promise<NotebookSheet[]> {
  const rows = await orm
    .select(SHEET_COLUMNS)
    .from(notebookSheetsTable)
    .where(eq(notebookSheetsTable.page_id, pageId))
    .orderBy(notebookSheetsTable.position, notebookSheetsTable.created_at);
  const ids = new Set(rows.map((s) => s.id));
  return rows.map((s) => {
    const links = parseLinks(s.links, ids);
    const tapes = parseTapes(s.tapes);
    return {
      id: s.id,
      position: s.position,
      paper: parsePaper(s.paper),
      background: parseBackground(s.background),
      ...(!!s.title && { title: s.title }),
      ...(!!s.bookmark && { bookmark: true }),
      ...(!!links.length && { links }),
      ...(!!tapes.length && { tapes }),
    };
  });
}
