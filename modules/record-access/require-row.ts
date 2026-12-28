import { one } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { assertRowAccess } from "./row-access";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import type { Identity, Row } from "@/modules/shared/types";
export async function requireRow(
  user: Identity,
  pageId: string,
  rowId: string,
  write = false,
) {
  const page = await requirePage(user, pageId, write);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  // Records of a database below a journal stay behind its PIN.
  await requireUnlocked(user, page);
  if (write && page.locked)
    throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  // Raw: SELECT * read as a Row.
  const row = await one<Row>(
    "SELECT * FROM rows WHERE id=? AND page_id=?",
    rowId,
    pageId,
  );
  if (!row) throw new HttpError(404, "Datensatz nicht gefunden.");
  await assertRowAccess(user, page, row, write);
  return { page, row };
}
