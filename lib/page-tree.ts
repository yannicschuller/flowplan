import { copyWorkflow } from "./workflows/store";
import { reconcileTagFields } from "./tag-fields";
import { ct } from "./content-locale";
import { copyWhiteboard } from "./whiteboard";
import { visibleRows } from "./row-access";
import { mapFileCell } from "./file-cells";
import { quotaCheckpoint } from "./instance-ops";
import { remapViewReferences } from "./view-references";
import { hiddenFieldsFor, ruledFields } from "./field-access";
import { copiedFields, copyDatabaseSettings, copyPdfTemplates, viewsWithout } from "./database-copy";
import { cleanRecordLayout, parseRecordLayout } from "./record-layout";
import { copiedRequiredRules } from "./field-required";
import { copiedPickerFilter } from "./relation-default-filter";
import { readablePickerFilters } from "./relation-default-filter-server";
import { remapLinkedAttributes } from "./linked-view-references";
import { remapRecordValue } from "./record-value-node";
import { remapFlowletBindings } from "./flowlet-copy";
import { remapLibraryNav } from "./page-blocks";
import { movedViews } from "./flowlet-surfaces";
import { copyFileSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { all, one, run, id, onTransactionRollback } from "./db";
import { requirePage } from "./permissions";
import { requireUnlocked } from "./journal-extras";
import { keepProtection } from "./protected-pages";
import { hiddenFileIds } from "./row-files";
import { linkFile } from "./file-links";
import { pageUsesFile } from "./file-usage";
import { createPage } from "./seed";
import { hiddenRecordPageIds } from "./record-pages";
import { cleanHtml, storedCleanDocument, type StoredHtml } from "./document-server";
import { relationPairs, insertRelationPair } from "./relation-sync";
import { copyDashboard, dashboardTiles } from "./dashboard";
import { copyNotebook } from "./notebook";
import { copyPageInk, copyRecordInk } from "./page-ink-store";
import { claimTicketPrefix } from "./ticket-refs";
import { copyPageMeta } from "./page-properties-server";
import { readableTemplateCells } from "./row-documents";
import type { Identity, Page, Field, Row } from "./types";
import { flatMapAsync, forEachAsync } from "./each-async";
import { localUpload, publishUpload } from "./storage";
// A page and everything below it, the page first.
export const pageTree = async (rootId: string) =>
  await all<Page & { depth: number }>(
    `WITH RECURSIVE tree(id,depth) AS (SELECT id,0 FROM pages WHERE id=? UNION ALL SELECT p.id,t.depth+1 FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL) SELECT p.*,t.depth FROM pages p JOIN tree t ON p.id=t.id ORDER BY t.depth,p.position`,
    rootId,
  );
// Called inside the command transaction. Permission-check the complete source
// tree before copying anything; never silently copy a restricted descendant.
export async function duplicatePageTree(user: Identity, root: Page) {
  const tree = await pageTree(root.id);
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
    const rows = await all<{ id: string; position: number }>(
      "SELECT id,position FROM pages WHERE space_id=? AND parent_id IS NOT DISTINCT FROM ? AND deleted_at IS NULL ORDER BY position,id",
      space_id,
      parent_id,
    );
    const positionOf = new Map(rows.map((x) => [x.id, x.position]));
    const siblings: string[] = [];
    for (const row of rows) {
      if (isCopy.has(row.id)) continue;
      siblings.push(row.id);
      const copy = copies.get(row.id);
      if (copy) siblings.push(copy), copies.delete(row.id);
    }
    siblings.push(...copies.values());
    // Only the positions that change are written.
    await forEachAsync(siblings, async (sibling, i) => {
      if (positionOf.get(sibling) !== i) await run("UPDATE pages SET position=? WHERE id=?", i, sibling);
    });
  }
}
// What takes long about a copy, done ahead of the command's transaction
// (lib/copy-ahead.ts), which holds up every other change while it runs:
// texts rewritten for the copies, documents converted for the editor, files
// copied next to the uploads folder. Only ever used where it is exactly what
// the transaction would make itself; whatever changed meanwhile it makes anew.
export type CopyPlan = {
  // The ids the copies get, by what they are copies of.
  ids: Map<string, string>;
  // readSources().print of the texts, and each text as rewritten.
  print: string;
  texts: Map<string, string>;
  // By the rewritten text.
  documents: Map<string, StoredHtml>;
  // By the file's id: the content copied and where it lies.
  files: Map<string, { key: string; path: string }>;
};
// By the root page of a tree, or by the space whose pages are copied;
// `spaces`: the ids of the copied spaces; `written`: called for every page
// the transaction writes.
export type CopyPlans = { trees: Map<string, CopyPlan>; spaces: Map<string, string>; written?: () => Promise<void> };
export const copyPlans = new AsyncLocalStorage<CopyPlans>();
export const plannedId = (ids: Map<string, string>, from: string) => {
  if (!ids.has(from)) ids.set(from, id());
  return ids.get(from)!;
};

// What is read of the pages before anything is copied: which records, files
// and properties come along as this person sees them, the ids their copies
// get, and the texts with every reference pointing to the copies.
// `newId`: the id of a page's, record's or file's copy; `each`: runs for
// every page before its records are read (duplicatePages creates the copy).
export async function readSources(
  user: Identity,
  tree: Page[],
  workspaceId: string,
  options: { root?: Page; spaces?: ReadonlyMap<string, string>; newId?: (source: string) => string; each?: (p: Page, copy: string) => Promise<void> },
) {
  const { root, spaces, newId = () => id(), each } = options;
  // Pages below records hidden from the copier stay out with their records (#231).
  const hiddenBelow = await hiddenRecordPageIds(user, tree);
  if (hiddenBelow.size) tree = tree.filter((p) => p.id === root?.id || !hiddenBelow.has(p.id));
  // Every page must be readable, journals behind a PIN unlocked.
  await forEachAsync(tree, async (p) => await requireUnlocked(user, await requirePage(user, p.id)));
  const hiddenFiles = new Set(await flatMapAsync(tree, async (p) => [...await hiddenFileIds(user, p)]));
  const pageIds = new Map<string, string>(),
    rowIds = new Map<string, string>(),
    fileIds = new Map<string, string>();
  const sourceRows = new Map<
    string,
    (Omit<Row, "cells"> & { cells: string })[]
  >();
  const sourceFields = new Map<string, Field[]>();
  // Properties the copier does not see stay out (#1992, lib/database-copy.ts).
  const hiddenFields = new Map<string, Set<string>>();
  for (const p of tree) {
    const copy = newId(p.id);
    pageIds.set(p.id, copy);
    await each?.(p, copy);
    if (p.kind === "database") {
      // Records hidden from the copier are not copied.
      const rs = await visibleRows(
        user,
        p,
        await all<Omit<Row, "cells"> & { cells: string }>(
          "SELECT * FROM rows WHERE page_id=? ORDER BY position",
          p.id,
        ),
      );
      sourceRows.set(p.id, rs);
      for (const r of rs) rowIds.set(r.id, newId(r.id));
      // Views name record templates too (#2004).
      for (const t of await all<{ id: string }>("SELECT id FROM row_templates WHERE page_id=?", p.id)) rowIds.set(t.id, newId(t.id));
      // For linked views of it in the copied documents (read ahead: the
      // HTML is rewritten synchronously below).
      const d = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", p.id);
      if (d) {
        const fields = JSON.parse(d.fields) as Field[];
        sourceFields.set(p.id, fields);
        const hidden = await hiddenFieldsFor(user, p, fields);
        hidden.delete(fields[0]?.id);
        hiddenFields.set(p.id, hidden);
      }
    }
    for (const f of await all<{ id: string }>(
      "SELECT id FROM files WHERE page_id=?",
      p.id,
    ))
      if (!hiddenFiles.has(f.id)) fileIds.set(f.id, newId(f.id));
  }
  // Files of other pages the copied ones show (#947, lib/file-links.ts): a
  // picture that was already in the workspace. The copy shows the same file,
  // through a link of its own; in another workspace, where links do not
  // reach, it gets the file itself.
  const links: { page: string; file: string }[] = [],
    adopted = new Map<string, string>();
  for (const p of tree)
    for (const f of await all<{ id: string }>("SELECT f.id FROM files f JOIN file_links l ON l.file_id=f.id WHERE l.page_id=? AND f.page_id<>? AND f.deleted_at IS NULL", p.id, p.id)) {
      if (hiddenFiles.has(f.id) || !(await pageUsesFile(p.workspace_id, p.id, f.id))) continue;
      if (!fileIds.has(f.id)) {
        const own = workspaceId !== p.workspace_id;
        fileIds.set(f.id, own ? newId(f.id) : f.id);
        if (own) {
          adopted.set(f.id, p.id);
          continue;
        }
      }
      links.push({ page: p.id, file: f.id });
    }
  const rewrite = (value: string) =>
    value
      .replace(/(\/api\/files\/)([\w-]+)/g, (match, prefix, fid) =>
        fileIds.has(fid) ? prefix + fileIds.get(fid) : match,
      )
      .replace(/(\/?#page=)([\w-]+)/g, (match, prefix, pid) =>
        pageIds.has(pid) ? prefix + pageIds.get(pid) : match,
      );
  // `fields`: the copy's properties; a cell of none of them (hidden from the
  // copier) stays out, and the state of a clock the copy does not have.
  const rewriteCells = (value: string, fields: Field[]) =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(JSON.parse(value)).filter(([key]) => fields.some((f) => f.id === key && f.type !== "sla" && f.type !== "button")).map(([key, cell]) => {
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
      remapLibraryNav(attribs, pageIds, spaces);
      remapRecordValue(attribs, pageIds, rowIds);
      for (const key of ["href", "src"])
        if (attribs[key]) attribs[key] = rewrite(attribs[key]);
      return { tagName, attribs };
    });
  // What the rewritten texts depend on: with the same print, the same text
  // is rewritten the same way.
  const print = () =>
    createHash("sha256")
      .update(JSON.stringify([pageIds, rowIds, fileIds, sourceFields, spaces ?? new Map()].map((m) => [...m])))
      .digest("hex");
  return { tree, hiddenFiles, pageIds, rowIds, fileIds, sourceRows, sourceFields, hiddenFields, links, adopted, rewrite, rewriteCells, rewriteHtml, print };
}
// All roots share one reference map, so links and relations between roots also copy.
// The caller owns the destination and SQL transaction; every source is read-checked.
// `owner` is who the copy belongs to in the destination (the copier unless
// someone else's starter content is copied, lib/starter-content.ts): pages,
// records, files and tags are made by them, while every source is still
// read-checked as `user`.
export async function duplicatePages(
  user: Identity,
  tree: Page[],
  workspaceId: string,
  spaceId: string,
  root?: Page,
  owner: Identity = user,
  // With a whole space copied: the copied spaces, for blocks that name one.
  spaces?: ReadonlyMap<string, string>,
) {
  const plan = copyPlans.getStore()?.trees.get(root?.id ?? tree[0]?.space_id ?? "");
  const quota = await quotaCheckpoint(workspaceId);
  const createdFiles: string[] = [];
  const source = await readSources(user, tree, workspaceId, {
    root,
    spaces,
    newId: plan ? (from) => plannedId(plan.ids, from) : undefined,
    each: async (p, copy) => {
      await createPage(workspaceId, spaceId, owner.id, p.id === root?.id ? `${p.title} ${ct("(Kopie)", "(copy)")}` : p.title, p.kind, null, "tasks", copy);
      // Tags and property values (lib/page-properties-server.ts).
      await copyPageMeta(owner, p.id, { id: copy, workspace_id: workspaceId, space_id: spaceId });
      if (p.journal_date) await run("UPDATE pages SET journal_date=? WHERE id=?", p.journal_date, copy);
    },
  });
  const { hiddenFiles, pageIds, rowIds, fileIds, sourceRows, hiddenFields, links, adopted, rewrite, rewriteCells } = source;
  tree = source.tree;
  // Texts made ready ahead, as long as they would still turn out the same.
  const texts = plan?.texts.size && plan.print === source.print() ? plan.texts : undefined;
  const rewriteHtml = (value: string) => texts?.get(value) ?? source.rewriteHtml(value);
  onTransactionRollback(() => {
    for (const path of createdFiles) {
      try {
        unlinkSync(path);
      } catch {}
    }
  });
  try {
    for (const p of tree) {
      await copyPlans.getStore()?.written?.();
      const target = pageIds.get(p.id)!;
      await run(
        "UPDATE pages SET parent_id=?,parent_row_id=?,icon=?,cover=?,cover_position=?,position=?,full_width=?,full_width_below=?,caption_numbers=?,font=?,icon_size=? WHERE id=?",
        p.id === root?.id ? root.parent_id : pageIds.get(p.parent_id!) || null,
        // Below a record: the copy of the record in the copied database (#231).
        p.id === root?.id
          ? (root.parent_row_id ?? null)
          : p.parent_row_id && pageIds.has(p.parent_id!)
            ? (rowIds.get(p.parent_row_id) ?? null)
            : null,
        rewrite(p.icon),
        rewrite(p.cover),
        p.cover_position ?? 50,
        p.id === root?.id ? p.position + 0.5 : p.position,
        p.full_width,
        p.full_width_below || 0,
        p.caption_numbers || 0,
        p.font,
        p.icon_size || "",
        target,
      );
      type FileRow = { id: string; page_id: string; name: string; mime: string; size: number; in_folder: number; content_key: string | null };
      const files = await all<FileRow>("SELECT * FROM files WHERE page_id=?", p.id);
      for (const [file, page] of adopted) if (page === p.id) files.push(...(await all<FileRow>("SELECT * FROM files WHERE id=?", file)));
      for (const f of files) {
        if (hiddenFiles.has(f.id)) continue;
        const fid = fileIds.get(f.id)!,
          dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
        mkdirSync(dir, { recursive: true });
        const destination = resolve(dir, fid);
        const ready = plan?.files.get(f.id);
        if (ready && ready.key === (f.content_key ?? f.id)) {
          renameSync(ready.path, destination);
          plan!.files.delete(f.id);
        }
        // Through the storage layer: the source may live only in the bucket.
        else copyFileSync((await localUpload(f.id)) ?? resolve(dir, f.id), destination);
        createdFiles.push(destination);
        await publishUpload(fid);
        await run(
          "INSERT INTO files(id,page_id,name,mime,size,created_by,in_folder) VALUES(?,?,?,?,?,?,?)",
          fid,
          target,
          f.name,
          f.mime,
          f.size,
          owner.id,
          (f.page_id === p.id && f.in_folder) || 0,
        );
      }
      if (p.kind === "workflow") {
        // The draft as a draft, never active (lib/workflows/store.ts).
        await copyWorkflow(p.id, target, workspaceId, owner.id);
      } else if (p.kind === "whiteboard") {
        await copyWhiteboard(p.id, target, pageIds, rewrite);
      } else if (p.kind === "dashboard") {
        await copyDashboard(await dashboardTiles(p.id), target, pageIds);
        // Tile titles and texts for search, as saved with the tiles.
        await run("UPDATE documents SET html=(SELECT html FROM documents WHERE page_id=?) WHERE page_id=?", p.id, target);
      } else if (p.kind === "notebook") {
        // Sheets, paper and ink; PDF backgrounds point to the copied files.
        await copyNotebook(p.id, target, fileIds, owner.id);
      } else if (p.kind === "folder") {
        // Folders (#1658) are their files, copied above.
      } else if (p.kind === "document" || p.kind === "journal") {
        const source = await one<{ html: string; state: Uint8Array | null }>("SELECT html,state FROM documents WHERE page_id=?", p.id);
        const html = rewriteHtml(source?.html || "");
        // Nothing in it points to what is copied: its state as it is, else
        // the one made ahead, else made now.
        const stored = source?.state && html === source.html ? { html, state: source.state } : (plan?.documents.get(html) ?? storedCleanDocument(html));
        await run(
          "UPDATE documents SET html=?,state=? WHERE page_id=?",
          stored.html,
          stored.state,
          target,
        );
        // Drawing blocks keep their ids: the copy gets their ink.
        await copyPageInk(p.id, target, undefined, owner.id, fileIds);
      } else {
        const source = (await one<{
          fields: string;
          views: string;
          record_layout: string;
        }>(
          "SELECT fields,views,record_layout FROM databases WHERE page_id=?",
          p.id,
        ))!;
        const hidden = hiddenFields.get(p.id) ?? new Set<string>();
        const stored = JSON.parse(source.fields) as Field[];
        const fields = copiedFields(stored, hidden);
        await run(
          "UPDATE databases SET record_layout=? WHERE page_id=?",
          hidden.size ? JSON.stringify(cleanRecordLayout(parseRecordLayout(JSON.parse(source.record_layout || "{}")), fields)) : source.record_layout || "{}",
          target,
        );
        // Picker filters (#1709) without what the copier does not see.
        // "Pflichtfeld" conditions (#1953) likewise.
        const copied = copiedRequiredRules(
          (await readablePickerFilters(user, copiedFields(await ruledFields(user, p, stored), hidden))).map((f) =>
            f.relationPage ? copiedPickerFilter({ ...f, relationPage: pageIds.get(f.relationPage) || f.relationPage }, pageIds.has(f.relationPage) ? rowIds : undefined) : f,
          ),
          rowIds,
        );
        await run(
          "UPDATE databases SET fields=?,views=? WHERE page_id=?",
          JSON.stringify(copied),
          JSON.stringify(
            remapViewReferences(
              viewsWithout(movedViews(JSON.parse(source.views), pageIds), hidden),
              fields,
              rowIds,
              sourceRows.get(p.id) || [],
            ),
          ),
          target,
        );
        // The copy gets a prefix of its own (WEB → WEB2).
        await claimTicketPrefix(target);
        for (const r of sourceRows.get(p.id) || []) {
          await run(
            "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,content,icon,cover,recurrence,access,repeat) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            rowIds.get(r.id)!,
            target,
            rewriteCells(r.cells, fields),
            r.position,
            owner.id,
            owner.id,
            rewriteHtml(r.content || ""),
            rewrite(r.icon || ""),
            rewrite(r.cover || ""),
            r.recurrence || "",
            r.access || "inherit",
            r.repeat || "",
          );
          if (workspaceId === p.workspace_id)
            await run(
              "INSERT INTO row_grants(row_id,user_id,group_id,role) SELECT ?,user_id,group_id,role FROM row_grants WHERE row_id=?",
              rowIds.get(r.id)!,
              r.id,
            );
          // Drawing blocks of the record's document keep their ids (#812).
          await copyRecordInk({ page: p.id, row: r.id }, { page: target, row: rowIds.get(r.id)! }, null, owner.id, fileIds);
        }
        const templates = new Map<string, string>();
        for (const t of await all<{
          id: string;
          name: string;
          cells: string;
          html: string;
          is_default: number;
        }>("SELECT * FROM row_templates WHERE page_id=? ORDER BY created_at", p.id)) {
          templates.set(t.id, rowIds.get(t.id) || id());
          await run(
            "INSERT INTO row_templates(id,page_id,name,cells,html,is_default,created_by) VALUES(?,?,?,?,?,?,?)",
            templates.get(t.id)!,
            target,
            t.name,
            // Without the values of properties hidden from the copier.
            rewriteCells(JSON.stringify(await readableTemplateCells(user, p, t.cells)), fields),
            rewriteHtml(t.html),
            t.is_default,
            owner.id,
          );
        }
        // Its settings (#1992) and PDF templates; what connects or shares it stays behind.
        await copyDatabaseSettings({
          source: p.id,
          target,
          owner: owner.id,
          fields,
          hidden,
          otherWorkspace: workspaceId !== p.workspace_id,
          spaces: new Map([[p.space_id as string, spaceId]]),
          templates,
          cells: (cells) => JSON.parse(rewriteCells(JSON.stringify(cells), fields)),
        });
        await copyPdfTemplates(p.id, target, workspaceId, owner.id, (logo) => {
          const file = /^\/api\/files\/([\w-]+)$/.exec(logo)?.[1];
          if (!file) return logo;
          return fileIds.has(file) ? rewrite(logo) : hiddenFiles.has(file) || workspaceId !== p.workspace_id ? "" : logo;
        });
        // Copied into another workspace: tag-backed properties use its tags (#79).
        if (workspaceId !== p.workspace_id) await reconcileTagFields(owner, target);
        const form = await one<{
          config: string;
          internal: number;
          anonymous: number;
        }>("SELECT config,internal,anonymous FROM forms WHERE page_id=?", p.id);
        if (form)
          await run(
            "INSERT INTO forms(page_id,token,enabled,internal,anonymous,config) VALUES(?,?,0,?,?,?)",
            target,
            id(),
            form.internal,
            form.anonymous,
            form.config,
          );
      }
    }
    // Relations of the pages to databases copied along (#1972): in this
    // workspace the property and its database stay the same.
    for (const p of tree)
      if (p.workspace_id !== workspaceId)
        await copyPageMeta(owner, p.id, { id: pageIds.get(p.id)!, workspace_id: workspaceId, space_id: spaceId }, { pages: pageIds, rows: rowIds });
    for (const link of links) await linkFile(fileIds.get(link.file)!, pageIds.get(link.page)!, owner.id);
    for (const pair of await relationPairs())
      if (pageIds.has(pair.left_page) && pageIds.has(pair.right_page) && !hiddenFields.get(pair.left_page)?.has(pair.left_field) && !hiddenFields.get(pair.right_page)?.has(pair.right_field)) {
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
