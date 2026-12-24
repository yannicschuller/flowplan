import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { copyWorkflow } from "@/modules/platform/workflow-page-hooks";
import { reconcileTagFields } from "@/modules/databases/tag-fields";
import { ct } from "@/modules/platform/content-locale";
import { copyWhiteboard } from "@/modules/whiteboards/whiteboard";
import { visibleRows } from "@/modules/record-access/row-access";
import { mapFileCell } from "@/modules/database-model/file-cells";
import { quotaCheckpoint } from "@/modules/instance/workspace-quota";
import { remapViewReferences } from "@/modules/database-model/view-references";
import { copiedPickerFilter } from "@/modules/database-model/relation-default-filter";
import { readablePickerFilters } from "@/modules/database-model/relation-default-filter-server";
import { remapLinkedAttributes } from "@/modules/databases/linked-view-references";
import { remapFlowletBindings } from "@/modules/document-model/flowlet-copy";
import { movedViews } from "@/modules/shared/flowlet-surfaces";
import { copyFileSync, mkdirSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { all, id, onTransactionRollback } from "@/modules/platform/db";
import { orm, prepared } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { filesTable } from "@/modules/platform/db-schema/files";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowGrantsTable } from "@/modules/platform/db-schema/row-grants";
import { rowTemplatesTable } from "@/modules/platform/db-schema/row-templates";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { keepProtection } from "@/modules/page-locks/protected-pages";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { createPage } from "@/modules/workspaces/page-create";
import { hiddenRecordPageIds } from "@/modules/databases/record-pages";
import { cleanHtml, storedDocument } from "../document-model/document-server";
import { relationPairs, insertRelationPair } from "@/modules/database-model/relation-sync";
import { copyDashboard, dashboardTiles } from "@/modules/document-model/dashboard-tiles";
import { copyNotebook } from "@/modules/notebooks/notebook";
import { copyPageInk, copyRecordInk } from "@/modules/notebooks/page-ink-store";
import { claimTicketPrefix } from "@/modules/database-model/ticket-refs";
import { copyPageMeta } from "./page-properties-server";
import { readableTemplateCells } from "@/modules/record-access/template-cells";
import type { Identity, Page, Field, Row, View } from "@/modules/shared/types";
import { flatMapAsync, forEachAsync } from "@/modules/shared/each-async";
import { localUpload, publishUpload } from "@/modules/platform/storage";
import { registerDuplicatePages } from "@/modules/workspaces/duplicate-pages";

// duplicateSpace (modules/workspaces/workspace-lifecycle.ts) copies
// through this registration instead of importing this module, so loading
// the lifecycle need not load the page copies (see duplicate-pages.ts).
registerDuplicatePages(duplicatePages);
// Prepared once (on first use): run for every copied page (#675, a
// duplicated selection copies a thousand), where building their SQL each
// time cost more than running it.
const pageId = sql.placeholder("pageId");
const pageFileIds = prepared(() => orm.select({ id: filesTable.id }).from(filesTable).where(eq(filesTable.page_id, pageId)).prepare("page_file_ids"));
const pageFiles = prepared(() =>
  orm
    .select({ id: filesTable.id, name: filesTable.name, mime: filesTable.mime, size: filesTable.size, in_folder: filesTable.in_folder })
    .from(filesTable)
    .where(eq(filesTable.page_id, pageId))
    .prepare("page_files"),
);
const documentHtml = prepared(() => orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, pageId)).limit(1).prepare("document_html"));
const setDocument = prepared(() =>
  orm
    .update(documentsTable)
    .set({ html: sql`${sql.placeholder("html")}`, state: sql`${sql.placeholder("state")}` })
    .where(eq(documentsTable.page_id, pageId))
    .prepare("document_set"),
);
const setPosition = prepared(() =>
  orm.update(pagesTable).set({ position: sql`${sql.placeholder("position")}` }).where(eq(pagesTable.id, sql.placeholder("id"))).prepare("page_position"),
);
// Called inside the command transaction. Permission-check the complete source
// tree before copying anything; never silently copy a restricted descendant.
export async function duplicatePageTree(user: Identity, root: Page) {
  // Raw: WITH RECURSIVE, whole pages (they are copied column by column).
  const tree = await all<Page & { depth: number }>(
    `WITH RECURSIVE tree(id,depth) AS (SELECT id,0 FROM pages WHERE id=? UNION ALL SELECT p.id,t.depth+1 FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL) SELECT p.*,t.depth FROM pages p JOIN tree t ON p.id=t.id ORDER BY t.depth,p.position`,
    root.id,
  );
  const copied = await duplicatePages(
    user,
    tree,
    root.workspace_id,
    root.space_id,
    root,
  );
  const copy = copied.pageIds.get(root.id)!;
  // The copy goes right after its source; renumbered as page.move does, so
  // several copies of one page do not tie. Inside pages.bulk once for all
  // copies at the end (withDeferredCopyPlacement).
  const pending = deferredPlacement.getStore();
  if (pending) pending.push({ source: root, copy });
  else await placeCopies([{ source: root, copy }]);
  return { id: copy, pages: tree.length };
}
type CopyPlacement = { source: Page; copy: string };
const deferredPlacement = new AsyncLocalStorage<CopyPlacement[]>();
// Duplicating a selection (pages.bulk, #675): the copies made inside `f`
// are put after their sources in one renumbering per list at the end,
// instead of renumbering the whole list for every copy (quadratic for
// thousands of pages).
export async function withDeferredCopyPlacement<T>(f: () => Promise<T>): Promise<T> {
  const pending: CopyPlacement[] = [];
  const result = await deferredPlacement.run(pending, f);
  await placeCopies(pending);
  return result;
}
async function placeCopies(placements: CopyPlacement[]) {
  const lists = new Map<string, CopyPlacement[]>();
  for (const placement of placements) {
    const key = `${placement.source.space_id}\0${placement.source.parent_id ?? ""}`;
    lists.set(key, [...(lists.get(key) ?? []), placement]);
  }
  for (const group of lists.values()) {
    const { space_id, parent_id } = group[0].source;
    const copies = new Map(group.map((x) => [x.source.id, x.copy]));
    const isCopy = new Set(copies.values());
    const rows = await orm
      .select({ id: pagesTable.id, position: pagesTable.position })
      .from(pagesTable)
      .where(and(eq(pagesTable.space_id, space_id), sql`${pagesTable.parent_id} is not distinct from ${parent_id}`, isNull(pagesTable.deleted_at)))
      .orderBy(asc(pagesTable.position), asc(pagesTable.id));
    const positionOf = new Map(rows.map((x) => [x.id, x.position]));
    const siblings: string[] = [];
    for (const row of rows) {
      if (isCopy.has(row.id)) continue;
      siblings.push(row.id);
      const copy = copies.get(row.id);
      if (copy) {
        siblings.push(copy);
        copies.delete(row.id);
      }
    }
    siblings.push(...copies.values());
    // Only the positions that change are written.
    await forEachAsync(siblings, async (sibling, i) => {
      if (positionOf.get(sibling) !== i) await setPosition().execute({ position: i, id: sibling });
    });
  }
}
// All roots share one reference map, so links and relations between roots also copy.
// The caller owns the destination and SQL transaction; every source is read-checked.
// `owner` is who the copy belongs to in the destination (the copier unless
// someone else's starter content is copied, modules/workspaces/starter-content.ts): pages,
// records, files and tags are made by them, while every source is still
// read-checked as `user`.
export async function duplicatePages(
  user: Identity,
  tree: Page[],
  workspaceId: string,
  spaceId: string,
  root?: Page,
  owner: Identity = user,
) {
  // Pages below records hidden from the copier stay out with their records (#231).
  const hiddenBelow = await hiddenRecordPageIds(user, tree);
  if (hiddenBelow.size) tree = tree.filter((p) => p.id === root?.id || !hiddenBelow.has(p.id));
  // Every page must be readable, journals behind a PIN unlocked.
  await forEachAsync(tree, async (p) => await requireUnlocked(user, await requirePage(user, p.id)));
  const hiddenFiles = new Set(await flatMapAsync(tree, async (p) => [...await hiddenFileIds(user, p)]));
  const quota = await quotaCheckpoint(workspaceId);
  const pageIds = new Map<string, string>(),
    rowIds = new Map<string, string>(),
    fileIds = new Map<string, string>(),
    createdFiles: string[] = [];
  const sourceRows = new Map<
    string,
    (Omit<Row, "cells"> & { cells: string })[]
  >();
  const sourceFields = new Map<string, Field[]>();
  for (const p of tree) {
    pageIds.set(
      p.id,
      await createPage(
        workspaceId,
        spaceId,
        owner.id,
        p.id === root?.id ? `${p.title} ${ct("(Kopie)", "(copy)")}` : p.title,
        p.kind,
      ),
    );
    // Tags and property values (modules/documents/page-properties-server.ts).
    await copyPageMeta(owner, p.id, { id: pageIds.get(p.id)!, workspace_id: workspaceId, space_id: spaceId });
    if (p.journal_date)
      await orm.update(pagesTable).set({ journal_date: p.journal_date }).where(eq(pagesTable.id, pageIds.get(p.id)!));
    if (p.kind === "database") {
      // Records hidden from the copier are not copied.
      const rs = await visibleRows(
        user,
        p,
        // Raw: whole records, copied column by column and checked by visibleRows.
        await all<Omit<Row, "cells"> & { cells: string }>(
          "SELECT * FROM rows WHERE page_id=? ORDER BY position",
          p.id,
        ),
      );
      sourceRows.set(p.id, rs);
      for (const r of rs) rowIds.set(r.id, id());
      // For linked views of it in the copied documents (read ahead: the
      // HTML is rewritten synchronously below).
      const [d] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, p.id)).limit(1);
      if (d) sourceFields.set(p.id, JSON.parse(d.fields));
    }
    for (const f of await pageFileIds().execute({ pageId: p.id }))
      if (!hiddenFiles.has(f.id)) fileIds.set(f.id, id());
  }
  const rewrite = (value: string) =>
    value
      .replace(/(\/api\/files\/)([\w-]+)/g, (match, prefix, fid) =>
        fileIds.has(fid) ? prefix + fileIds.get(fid) : match,
      )
      .replace(/(\/?#page=)([\w-]+)/g, (match, prefix, pid) =>
        pageIds.has(pid) ? prefix + pageIds.get(pid) : match,
      );
  const rewriteCells = (value: string, fields: Field[]) =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(JSON.parse(value)).map(([key, cell]) => {
          const field = fields.find((f) => f.id === key);
          if (field?.type === "relation" && Array.isArray(cell))
            return [key, cell.map((rid) => rowIds.get(rid) || rid)];
          if (field?.type === "files") return [key, mapFileCell(cell, rewrite)];
          return [key, cell];
        }),
      ),
    );
  const rewriteHtml = (value: string) =>
    cleanHtml(value, (tagName, attributes) => {
      const attribs = remapLinkedAttributes(
        { ...attributes },
        pageIds,
        rowIds,
        (source) => {
          const fields = sourceFields.get(source);
          return fields ? { fields, rows: sourceRows.get(source) || [] } : undefined;
        },
      );
      remapFlowletBindings(attribs, pageIds);
      for (const key of ["href", "src"])
        if (attribs[key]) attribs[key] = rewrite(attribs[key]);
      return { tagName, attribs };
    });
  onTransactionRollback(() => {
    for (const path of createdFiles) {
      try {
        unlinkSync(path);
      } catch {}
    }
  });
  try {
    for (const p of tree) {
      const target = pageIds.get(p.id)!;
      await orm
        .update(pagesTable)
        .set({
          parent_id: p.id === root?.id ? root.parent_id : pageIds.get(p.parent_id!) || null,
          // Below a record: the copy of the record in the copied database (#231).
          parent_row_id:
            p.id === root?.id
              ? (root.parent_row_id ?? null)
              : p.parent_row_id && pageIds.has(p.parent_id!)
                ? (rowIds.get(p.parent_row_id) ?? null)
                : null,
          icon: rewrite(p.icon),
          cover: rewrite(p.cover),
          cover_position: p.cover_position ?? 50,
          position: p.id === root?.id ? p.position + 0.5 : p.position,
          full_width: p.full_width,
          caption_numbers: p.caption_numbers || 0,
          font: p.font,
          icon_size: p.icon_size || "",
        })
        .where(eq(pagesTable.id, target));
      for (const f of await pageFiles().execute({ pageId: p.id })) {
        if (hiddenFiles.has(f.id)) continue;
        const fid = fileIds.get(f.id)!,
          dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
        mkdirSync(dir, { recursive: true });
        const destination = resolve(dir, fid);
        // Through the storage layer: the source may live only in the bucket.
        copyFileSync((await localUpload(f.id)) ?? resolve(dir, f.id), destination);
        createdFiles.push(destination);
        await publishUpload(fid);
        await orm.insert(filesTable).values({ id: fid, page_id: target, name: f.name, mime: f.mime, size: f.size, created_by: owner.id, in_folder: f.in_folder || 0 });
      }
      if (p.kind === "workflow") {
        // The draft as a draft, never active (modules/workflows/store.ts).
        await copyWorkflow(p.id, target, workspaceId, owner.id);
      } else if (p.kind === "whiteboard") {
        await copyWhiteboard(p.id, target, pageIds, rewrite);
      } else if (p.kind === "dashboard") {
        await copyDashboard(await dashboardTiles(p.id), target, pageIds);
        // Tile titles and texts for search, as saved with the tiles.
        const src = alias(documentsTable, "src");
        await orm
          .update(documentsTable)
          .set({ html: sql`(${orm.select({ html: src.html }).from(src).where(eq(src.page_id, p.id))})` })
          .where(eq(documentsTable.page_id, target));
      } else if (p.kind === "notebook") {
        // Sheets, paper and ink; PDF backgrounds point to the copied files.
        await copyNotebook(p.id, target, fileIds, owner.id);
      } else if (p.kind === "folder") {
        // Folders (#1658) are their files, copied above.
      } else if (p.kind === "document" || p.kind === "journal") {
        const [source] = await documentHtml().execute({ pageId: p.id });
        const stored = storedDocument(rewriteHtml(source?.html || ""));
        await setDocument().execute({ html: stored.html, state: stored.state, pageId: target });
        // Drawing blocks keep their ids: the copy gets their ink.
        await copyPageInk(p.id, target, undefined, owner.id, fileIds);
      } else {
        const source = (
          await orm
            .select({ fields: databasesTable.fields, views: databasesTable.views, record_layout: databasesTable.record_layout })
            .from(databasesTable)
            .where(eq(databasesTable.page_id, p.id))
            .limit(1)
        )[0]!;
        await orm.update(databasesTable).set({ record_layout: source.record_layout || "{}" }).where(eq(databasesTable.page_id, target));
        const fields = storedFieldsSchema.parse(JSON.parse(source.fields));
        // Picker filters (#1709) without what the copier does not see.
        const copied = (await readablePickerFilters(user, fields)).map((f) =>
          f.relationPage ? copiedPickerFilter({ ...f, relationPage: pageIds.get(f.relationPage) || f.relationPage }, pageIds.has(f.relationPage) ? rowIds : undefined) : f,
        );
        await orm.update(databasesTable).set({
          fields: JSON.stringify(copied),
          views: JSON.stringify(
            remapViewReferences(
              movedViews<View>(JSON.parse(source.views), pageIds),
              JSON.parse(source.fields),
              rowIds,
              sourceRows.get(p.id) || [],
            ),
          ),
        }).where(eq(databasesTable.page_id, target));
        // The copy gets a prefix of its own (WEB → WEB2).
        await claimTicketPrefix(target);
        for (const r of sourceRows.get(p.id) || []) {
          await orm.insert(rowsTable).values({
            id: rowIds.get(r.id)!,
            page_id: target,
            cells: rewriteCells(r.cells, fields),
            position: r.position,
            created_by: owner.id,
            updated_by: owner.id,
            content: rewriteHtml(r.content || ""),
            icon: rewrite(r.icon || ""),
            cover: rewrite(r.cover || ""),
            recurrence: r.recurrence || "",
            access: r.access || "inherit",
            repeat: r.repeat || "",
          });
          if (workspaceId === p.workspace_id) {
            const g = rowGrantsTable;
            await orm.insert(g).select(
              orm
                .select({ row_id: sql<string>`${rowIds.get(r.id)!}`.as("row_id"), user_id: g.user_id, group_id: g.group_id, role: g.role })
                .from(g)
                .where(eq(g.row_id, r.id)),
            );
          }
          // Drawing blocks of the record's document keep their ids (#812).
          await copyRecordInk({ page: p.id, row: r.id }, { page: target, row: rowIds.get(r.id)! }, null, owner.id, fileIds);
        }
        const rt = rowTemplatesTable;
        for (const t of await orm.select({ name: rt.name, cells: rt.cells, html: rt.html, is_default: rt.is_default }).from(rt).where(eq(rt.page_id, p.id)))
          await orm.insert(rt).values({
            id: id(),
            page_id: target,
            name: t.name,
            // Without the values of properties hidden from the copier.
            cells: rewriteCells(JSON.stringify(await readableTemplateCells(user, p, t.cells)), fields),
            html: rewriteHtml(t.html),
            is_default: t.is_default,
            created_by: owner.id,
          });
        // Copied into another workspace: tag-backed properties use its tags (#79).
        if (workspaceId !== p.workspace_id) await reconcileTagFields(owner, target);
        const [form] = await orm
          .select({ config: formsTable.config, internal: formsTable.internal, anonymous: formsTable.anonymous })
          .from(formsTable)
          .where(eq(formsTable.page_id, p.id))
          .limit(1);
        if (form)
          await orm
            .insert(formsTable)
            .values({ page_id: target, token: id(), enabled: 0, internal: form.internal, anonymous: form.anonymous, config: form.config });
      }
    }
    for (const pair of await relationPairs())
      if (pageIds.has(pair.left_page) && pageIds.has(pair.right_page)) {
        const copied = {
          ...pair,
          id: id(),
          left_page: pageIds.get(pair.left_page)!,
          right_page: pageIds.get(pair.right_page)!,
        };
        await insertRelationPair(copied);
      }
    // Copies of protected pages (#950) stay protected – in another space
    // under the source space's password when that space has none.
    await keepProtection(tree, pageIds, spaceId);
    await quota();
    return { pageIds, pages: tree.length };
  } catch (error) {
    for (const path of createdFiles) {
      try {
        unlinkSync(path);
      } catch {}
    }
    throw error;
  }
}
