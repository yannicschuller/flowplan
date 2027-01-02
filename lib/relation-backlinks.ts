import { recordTitle } from "./record-title";
import { rowRole, rowRoleResolver } from "./row-access";
import { hiddenFieldsFor } from "./field-access";
import { all, one } from "./db";
import { pageRole, requirePage } from "./permissions";
import { textBacklinks } from "./text-backlinks";
import { journalLocked, requireUnlocked } from "./journal-extras";
import { discoveryFilter, type DiscoveryFilter } from "./discovery-lists-server";
import type { Field, Identity, Page } from "./types";

export type Backlink = {
  pageId: string;
  pageTitle: string;
  // Missing for a page whose text links to the record.
  rowId?: string;
  title: string;
  // The relation property; empty for a link in a text.
  field: string;
  // Of a link in a text (lib/text-backlinks.ts).
  icon?: string;
  kind?: string;
  // The space it is in (#2011).
  space?: { id: string; name: string };
};
// Records in readable databases whose relation properties point at this record.
export async function relationBacklinks(
  user: Identity,
  pageId: string,
  rowId: string,
  limit = 100,
  filter?: DiscoveryFilter,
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
    if (filter?.leavesOut(source)) continue;
    // Records below a journal behind a PIN not entered stay unnamed.
    if (!(await pageRole(user, source)) || await journalLocked(user, source)) continue;
    const hidden = await hiddenFieldsFor(user, source, JSON.parse(source.fields));
    const fields = (JSON.parse(source.fields) as Field[]).filter(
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
      if (!visible(row) || filter?.leavesOut(source, row.id)) continue;
      const cells = JSON.parse(row.cells) as Record<string, unknown>;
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
              (await recordTitle(JSON.parse(source.fields), cells, undefined, { reader: user })) ||
              "Ohne Titel",
            field: field.name,
            ...(filter ? { space: filter.space(source) } : {}),
          });
        if (links.length >= limit) return links;
      }
    }
  }
  return links;
}

// Everything that leads to a record: relations first, then links in the
// texts of pages and records. As the person chose to see them (#2011,
// lib/discovery-lists.ts).
export async function recordBacklinks(user: Identity, pageId: string, rowId: string): Promise<Backlink[]> {
  const page = await requirePage(user, pageId);
  const filter = await discoveryFilter(user, page, rowId);
  const relations = await relationBacklinks(user, pageId, rowId, undefined, filter);
  const target = await one<{ id: string; access: string; created_by: string }>(
    "SELECT id,access,created_by FROM rows WHERE id=? AND page_id=?",
    rowId,
    page.id,
  );
  if (!target || !(await rowRole(user, page, target))) return [];
  return [
    ...relations,
    ...(await textBacklinks(user, page, rowId, undefined, { filter })).map((link) => ({
      pageId: link.id,
      pageTitle: link.pageTitle || "",
      ...(link.rowId ? { rowId: link.rowId } : {}),
      title: link.title || "Ohne Titel",
      field: "",
      icon: link.icon,
      kind: link.kind,
      space: link.space,
    })),
  ];
}
