import { rowRole, rowRoleResolver } from "@/modules/record-access/row-access";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { all, one } from "@/modules/platform/db";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { cellText } from "@/modules/shared/cell-text";
import { textBacklinks } from "@/modules/document-model/text-backlinks";
import { journalLocked, requireUnlocked } from "@/modules/page-locks/page-locks";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

export type Backlink = {
  pageId: string;
  pageTitle: string;
  // Missing for a page whose text links to the record.
  rowId?: string;
  title: string;
  // The relation property; empty for a link in a text.
  field: string;
};
// Records in readable databases whose relation properties point at this record.
export async function relationBacklinks(
  user: Identity,
  pageId: string,
  rowId: string,
  limit = 100,
): Promise<Backlink[]> {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  const target = await one<{ id: string; access: string; created_by: string }>(
    "SELECT id,access,created_by FROM rows WHERE id=? AND page_id=?",
    rowId,
    page.id,
  );
  if (!target || !(await rowRole(user, page, target))) return [];
  const sources = await all<Page & { fields: string }>(
    `SELECT p.*,d.fields FROM databases d JOIN pages p ON p.id=d.page_id
     WHERE p.workspace_id=? AND p.deleted_at IS NULL AND d.fields LIKE ?`,
    page.workspace_id,
    `%${page.id}%`,
  );
  const links: Backlink[] = [];
  for (const source of sources) {
    // Records below a journal behind a PIN not entered stay unnamed.
    if (!(await pageRole(user, source)) || await journalLocked(user, source)) continue;
    const sourceFields: Field[] = JSON.parse(source.fields);
    const hidden = await hiddenFieldsFor(user, source, sourceFields);
    const fields = sourceFields.filter(
      (f) =>
        f.type === "relation" &&
        f.relationPage === page.id &&
        !hidden.has(f.id),
    );
    if (!fields.length) continue;
    const visible = await rowRoleResolver(user, source);
    for (const row of await all<{
      id: string;
      cells: string;
      access: string;
      created_by: string;
    }>(
      "SELECT id,cells,access,created_by FROM rows WHERE page_id=? AND cells LIKE ? ORDER BY position",
      source.id,
      `%${rowId}%`,
    )) {
      if (!visible(row)) continue;
      const cells: Row["cells"] = JSON.parse(row.cells);
      for (const field of fields) {
        const value = cells[field.id];
        if (
          Array.isArray(value) &&
          value.includes(rowId) &&
          !(source.id === page.id && row.id === rowId)
        )
          links.push({
            pageId: source.id,
            pageTitle: source.title,
            rowId: row.id,
            title:
              cellText(cells[sourceFields[0]?.id]) ||
              "Ohne Titel",
            field: field.name,
          });
        if (links.length >= limit) return links;
      }
    }
  }
  return links;
}

// Everything that leads to a record: relations first, then links in the
// texts of pages and records.
export async function recordBacklinks(user: Identity, pageId: string, rowId: string): Promise<Backlink[]> {
  const relations = await relationBacklinks(user, pageId, rowId);
  const page = await requirePage(user, pageId);
  const target = await one<{ id: string; access: string; created_by: string }>(
    "SELECT id,access,created_by FROM rows WHERE id=? AND page_id=?",
    rowId,
    page.id,
  );
  if (!target || !(await rowRole(user, page, target))) return [];
  return [
    ...relations,
    ...(await textBacklinks(user, page, rowId)).map((link) => ({
      pageId: link.id,
      pageTitle: link.pageTitle || "",
      ...(!!link.rowId && { rowId: link.rowId }),
      title: link.title || "Ohne Titel",
      field: "",
    })),
  ];
}
