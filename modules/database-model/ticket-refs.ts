// Ticket numbers on the server: one ID property per database, prefixes are
// optional (without one the ID is the plain number, 1, 2, 3 …) and unique in
// a workspace, and "WEB-123" resolves to its record for whoever
// may read it (links in text, Git commits).
import { and, eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { journalLocked } from "@/modules/page-locks/page-locks";
import { cellText } from "@/modules/shared/cell-text";
import { ticketId } from "./ticket-ids";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { filterAsync } from "@/modules/shared/each-async";

async function storedFields(pageId: string): Promise<{ fields: string } | undefined> {
  return (await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0];
}

export async function validateTicketPrefix(page: Page, fields: Field[]) {
  const ids = fields.filter((f) => f.type === "id");
  if (ids.length > 1) throw new HttpError(400, "Eine Datenbank hat höchstens eine ID-Eigenschaft.");
  const prefix = ids[0]?.prefix;
  // Without a prefix the ID counts up on its own (#313): nothing to keep unique.
  if (!prefix) return;
  // An unchanged prefix stays editable, even if another database shares it.
  const stored = await storedFields(page.id);
  if (stored) {
    const fields: Field[] = JSON.parse(stored.fields);
    if (fields.some((f) => f.type === "id" && f.prefix === prefix)) return;
  }
  for (const other of await prefixes(page.workspace_id))
    if (other.prefix === prefix && other.pageId !== page.id)
      throw new HttpError(409, `Das Präfix ${prefix} nutzt schon „${other.title}“.`);
}

import { claimTicketPrefix, prefixes } from "@/modules/workspaces/ticket-prefixes";
// (the two moved to modules/workspaces/ticket-prefixes.ts, see there)
export { claimTicketPrefix, prefixes };
// The prefixes a person can resolve (for highlighting references).
export async function readablePrefixes(user: Identity, workspaceId: string) {
  return (await filterAsync(await prefixes(workspaceId), async (p) => {
      try {
        return !(await journalLocked(user, await requirePage(user, p.pageId)));
      } catch {
        return false;
      }
    }))
    .map((p) => ({ prefix: p.prefix, pageId: p.pageId, title: p.title }));
}

// "WEB-123" → the record, or null when it does not exist or is not visible.
export async function resolveTicket(user: Identity | null, workspaceId: string, key: string) {
  const match = /^([A-Z][A-Z0-9]{0,9})-(\d{1,7})$/.exec(key.trim().toUpperCase());
  if (!match) return null;
  const target = (await prefixes(workspaceId)).find((p) => p.prefix === match[1]);
  if (!target) return null;
  const [row] = await orm
    .select({ id: rowsTable.id, cells: rowsTable.cells, number: rowsTable.number })
    .from(rowsTable)
    .where(and(eq(rowsTable.page_id, target.pageId), eq(rowsTable.number, Number(match[2]))))
    .limit(1);
  if (!row) return null;
  let page: Pick<Page, "id" | "title">;
  if (user) {
    let readable: Page;
    try {
      readable = await requirePage(user, target.pageId);
    } catch {
      return null;
    }
    if (await journalLocked(user, readable) || (await hiddenRowIds(user, readable)).has(row.id)) return null;
    page = readable;
  } else page = (await orm.select().from(pagesTable).where(eq(pagesTable.id, target.pageId)).limit(1))[0];
  const fields: Field[] = JSON.parse((await storedFields(page.id))!.fields);
  const cells: Row["cells"] = JSON.parse(row.cells);
  const title = fields.find((f) => f.type !== "id");
  const status = fields.find((f) => f.type === "select" && /status|stand|zustand/i.test(f.name));
  return {
    key: ticketId(target.field, row.number),
    pageId: page.id,
    rowId: row.id,
    database: page.title,
    title: cellText(cells[title?.id || "title"]).slice(0, 300),
    status: status ? cellText(cells[status.id]) : "",
  };
}
