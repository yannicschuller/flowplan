// The name of a record a text or a picture on a display points to, apart from
// ./records.ts so that ./picture.ts does not load it back.
import { z } from "zod";
import { one } from "@/modules/platform/db";
import { rowRole } from "@/modules/record-access/row-access";
import { recordTitle } from "./format";
import type { Reader } from "./access";
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import type { Page, Row } from "@/modules/shared/types";

const storedCells = z.custom<Row["cells"]>((value) => z.record(z.string(), z.unknown()).safeParse(value).success);
function parsed<T>(schema: z.ZodType<T>, text: string | undefined, fallback: T): T {
  try {
    return schema.safeParse(JSON.parse(text || "null")).data ?? fallback;
  } catch {
    return fallback;
  }
}

// The title of a record a text names; null when it may not be named.
export async function recordName(reader: Reader, page: Page, rowId: string): Promise<string | null> {
  if (page.kind !== "database") return null;
  const row = await one<{ id: string; access: string; created_by: string | null; cells: string }>("SELECT id,access,created_by,cells FROM rows WHERE id=? AND page_id=?", rowId, page.id);
  if (!row || row.access === "private" || !(await rowRole(reader.user, page, row))) return null;
  const raw = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id);
  return recordTitle(parsed(storedFieldsSchema, raw?.fields, []), { cells: parsed(storedCells, row.cells, {}) }, reader.ctx);
}
