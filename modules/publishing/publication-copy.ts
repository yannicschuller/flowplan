import { ct } from "@/modules/platform/content-locale";
import { withoutFlowletData } from "@/modules/document-model/flowlet-copy";
import { embedPageId } from "@/modules/document-model/page-embed";
import { copyFileSync, mkdirSync, unlinkSync } from "node:fs";
import { quotaCheckpoint } from "@/modules/instance/workspace-quota";
import { resolve } from "node:path";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { all, id, one, onTransactionRollback } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { publicationsTable } from "@/modules/platform/db-schema/publications";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { requireMember, spaceRole } from "@/modules/workspaces/permissions";
import { publicFile, publicTree } from "./publication";
import { publicField } from "@/modules/record-access/public-fields";
import { publicHiddenFieldIds } from "@/modules/record-access/field-access";
import { cleanHtml, cleanHtmlAsync, storedDocument } from "@/modules/document-model/document-server";
import { ensureRowDocument } from "@/modules/document-model/row-document";
import { createPage } from "@/modules/workspaces/seed";
import { imageFileId } from "@/modules/ui/page-appearance";
import { fileIdOf } from "@/modules/database-model/file-cells";
import type { Field, Identity, Page, Row, Space, View } from "@/modules/shared/types";
import { localUpload, publishUpload } from "@/modules/platform/storage";
import { pageModule, requireModule } from "@/modules/feature-modules/instance-modules";
import { databaseSettings, storeSettings } from "@/modules/databases/database-settings-store";
import { fittingStudySettings } from "@/modules/shared/study-schema";
import { splitViewSource, viewSource } from "@/modules/shared/image-view";
import { guestBoardItems, isCanvasObject, isText, type CanvasValue, type Props } from "./share-canvas";
import { writeWhiteboard } from "@/modules/whiteboards/whiteboard";
import { copyNotebook, notebookSheets, writeSheetMeta } from "@/modules/notebooks/notebook";
import { exportedFiles } from "@/modules/folders/folder-export";
import * as Y from "yjs";

// What a copy of a publication can hold (#1414): documents and databases,
// whiteboards as their visitors see them, notebooks with their sheets, paper
// and handwriting, folders with their files. Other kinds (a journal, a dashboard) are left out – their
// sub-pages come along below the nearest copied page – and named in the
// answer instead of failing the whole copy.
export const COPYABLE_KINDS = new Set<Page["kind"]>(["document", "database", "whiteboard", "notebook", "folder"]);
// A board's element of the copy: never comments, people's stamps or votes;
// cards and links only to copied pages; mentions and page links in texts
// become their plain label unless the page came along.
export function copiedBoardItem(raw: Props, pageIds: Map<string, string>, files: Map<string, string>): Props | null {
  if (raw.type === "comment") return null;
  const out: Props = {};
  const file = (value: string) => (files.has(value) ? files.get(value)! : value);
  const fileJson = (value: CanvasValue): CanvasValue =>
    isText(value)
      ? file(value)
      : Array.isArray(value)
        ? value.map(fileJson)
        : isCanvasObject(value)
          ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fileJson(v)]))
          : value;
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || ["messages", "stamps", "votes", "author", "rowId"].includes(key)) continue;
    if (key === "pageId") {
      if (isText(value) && pageIds.has(value)) out.pageId = pageIds.get(value);
    } else if (key === "src" || key === "url") {
      const next = isText(value) ? file(value) : "";
      // A picture the publication does not serve stays behind.
      if (next && !next.startsWith("/api/share/")) out[key] = next;
    } else if (key === "preview" || key === "links") {
      out[key] = fileJson(value);
    } else if (key === "link" && isText(value)) {
      // An element or page of another board: of a copied page, or gone.
      const page = /^\/?#page=([\w-]+)/.exec(value)?.[1];
      if (!page) out.link = value;
      else if (pageIds.has(page)) out.link = value.replace(page, pageIds.get(page)!);
    } else if (key === "text" && isText(value)) {
      out.text = value.replace(/\[([^\]]*)\]\(((?:mention:|\/?#page=)[^)\s]*)\)/g, (whole, label: string, target: string) => {
        const page = /#page=([\w-]+)/.exec(target)?.[1];
        return page && pageIds.has(page) ? `[${label}](${target.replace(page, pageIds.get(page)!)})` : label;
      });
    } else out[key] = value;
  }
  // A card shows a page; without one that came along it would be empty.
  if (raw.type === "card" && !out.pageId) return null;
  return out;
}

// Visitors may copy a publication into their own workspace. Only what the
// publication shows is copied: published pages, public properties, published
// files and record documents. Relations, people, computed properties, private
// linked views, comments, versions and share settings stay behind.
export async function copyPublication(user: Identity, input: { token?: string; workspaceId?: string; spaceId?: string }) {
  const b = z
    .object({
      token: z.string().min(1).max(200),
      workspaceId: z.string().uuid(),
      spaceId: z.string().uuid(),
    })
    .parse(input);
  const [publication] = await orm
    .select({ allow_copy: publicationsTable.allow_copy, password_hash: publicationsTable.password_hash })
    .from(publicationsTable)
    .innerJoin(pagesTable, eq(pagesTable.id, publicationsTable.page_id))
    .where(and(eq(pagesTable.public_token, b.token), isNull(pagesTable.deleted_at)))
    .limit(1);
  // A publication behind a password stays with those who know it.
  if (!publication || !publication.allow_copy || publication.password_hash)
    throw new HttpError(
      403,
      "Diese Veröffentlichung darf nicht kopiert werden.",
    );
  const { root, pages } = await publicTree(b.token);
  await requireMember(user, b.workspaceId, "editor");
  const quota = await quotaCheckpoint(b.workspaceId);
  // Raw: the whole space (SELECT *), read as a Space.
  const space = await one<Space>(
    "SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL",
    b.spaceId,
    b.workspaceId,
  );
  if (!space || !["editor", "owner"].includes(await spaceRole(user, space) || ""))
    throw new HttpError(403, "Keine Schreibrechte im Zielbereich.");
  const pageIds = new Map<string, string>(),
    fileIds = new Map<string, string>();
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
  // Copies a file only when the publication itself serves it.
  const copyFile = async (url: string) => {
    const fid = fileIdOf(url) || imageFileId(url);
    if (!fid) return url;
    if (fileIds.has(fid)) return `/api/files/${fileIds.get(fid)}`;
    let file: { page_id: string; shown_on: string };
    try {
      file = await publicFile(b.token, fid);
    } catch {
      return "";
    }
    // The copy belongs to the copied page that shows it: its own, or the
    // page a library file is linked to (#947, modules/files/file-links.ts).
    const target = pageIds.get(file.page_id) ?? pageIds.get(file.shown_on);
    if (!target) return "";
    const nid = id();
    // Through the storage layer: the source may live only in the bucket.
    const source = await localUpload(fid);
    if (!source) throw new HttpError(404, "Datei fehlt.");
    mkdirSync(dir, { recursive: true });
    copyFileSync(source, resolve(dir, nid));
    onTransactionRollback(() => unlinkSync(resolve(dir, nid)));
    await publishUpload(nid);
    const meta = (await orm.select({ name: filesTable.name, mime: filesTable.mime, size: filesTable.size, in_folder: filesTable.in_folder }).from(filesTable).where(eq(filesTable.id, fid)).limit(1))[0]!;
    await orm.insert(filesTable).values({ id: nid, page_id: target, name: meta.name, mime: meta.mime, size: meta.size, created_by: user.id, in_folder: meta.in_folder && pageIds.get(file.page_id) === target ? 1 : 0 });
    fileIds.set(fid, nid);
    return `/api/files/${nid}`;
  };
  // A cover keeps its crop and turn (#804).
  const copyCover = async (url: string) => {
    const copied = await copyFile(url);
    return copied ? viewSource(copied, splitViewSource(url).view, "#") : copied;
  };
  const rewriteHtml = async (html: string) =>
    await cleanHtmlAsync(await withoutFlowletData(cleanHtml(html)), async (tagName, attribs) => {
      const attrs = { ...attribs };
      // Linked database blocks point at sources the visitor cannot read.
      if (attrs["data-linked-database"]) {
        delete attrs["data-linked-source"];
        delete attrs["data-linked-views"];
        delete attrs["data-linked-version"];
      }
      // A live embed (#809): of a copied page, the copy; else nothing.
      if (attrs["data-page-embed"]) {
        const source = embedPageId(attrs["data-page-embed"]);
        if (pageIds.has(source)) attrs["data-page-embed"] = `/#page=${pageIds.get(source)}`;
        else {
          delete attrs["data-page-embed"];
          delete attrs["data-embed-block"];
          delete attrs["data-embed-heading"];
        }
      }
      for (const key of ["src", "href", "data-pdf", "data-model"]) {
        if (!attrs[key]) continue;
        if (fileIdOf(attrs[key])) {
          const copied = await copyFile(attrs[key]);
          if (copied) attrs[key] = copied;
          else delete attrs[key];
        }
        // Page and block links (#88): the copy's blocks keep their ids.
        const link = /^\/?#page=([\w-]+)((?:&block=[\w-]{1,64})?)$/.exec(attrs[key] || "");
        if (link) {
          if (pageIds.has(link[1]))
            attrs[key] = `/#page=${pageIds.get(link[1])}${link[2]}`;
          else delete attrs[key];
        }
      }
      return { tagName, attribs: attrs };
    });
  // Parents before children, so every copy can be attached immediately.
  const ordered: Page[] = [];
  // The tops: the published page – or, for a published space, every page
  // whose parent is not part of it (its top-level pages).
  const inTree = new Set(pages.map((p) => p.id));
  const top = (x: Page) => x.id === root.id || !x.parent_id || !inTree.has(x.parent_id);
  const visit = (parent: string | null) => {
    for (const p of pages.filter((x) =>
      parent === null ? top(x) : x.parent_id === parent && !top(x),
    )) {
      ordered.push(p);
      visit(p.id);
    }
  };
  visit(null);
  // Kinds a copy cannot hold are named in the answer (#1414).
  const skipped = ordered.filter((p) => !COPYABLE_KINDS.has(p.kind)).map((p) => ({ id: p.id, title: p.title, kind: p.kind }));
  const copied = ordered.filter((p) => COPYABLE_KINDS.has(p.kind));
  if (!copied.length) throw new HttpError(409, "Diese Veröffentlichung enthält keine Seite, die sich kopieren lässt.");
  // Nothing of a kind switched off for the instance (#386).
  for (const p of copied) await requireModule(pageModule(p));
  const byId = new Map(pages.map((p) => [p.id, p]));
  // Below a page left out: the nearest copied page above it.
  const copiedParent = (p: Page) => {
    for (let at = p; !top(at) && at.parent_id; ) {
      const parent = byId.get(at.parent_id);
      if (!parent) return null;
      if (pageIds.has(parent.id)) return pageIds.get(parent.id)!;
      at = parent;
    }
    return null;
  };
  for (const p of copied) {
    const copy = await createPage(
      b.workspaceId,
      b.spaceId,
      user.id,
      p.id === root.id || !pageIds.size ? `${p.title} ${ct("(Kopie)", "(copy)")}` : p.title,
      p.kind,
      copiedParent(p),
    );
    pageIds.set(p.id, copy);
  }
  for (const p of copied) {
    const copy = pageIds.get(p.id)!;
    const icon = imageFileId(p.icon) ? (await copyFile(p.icon)) : p.icon;
    const cover = imageFileId(p.cover) ? (await copyCover(p.cover)) : p.cover;
    await orm
      .update(pagesTable)
      .set({
        icon: icon || "file",
        cover,
        cover_position: p.cover_position ?? 50,
        full_width: p.full_width,
        caption_numbers: p.caption_numbers || 0,
        font: p.font,
        position: p.position,
      })
      .where(eq(pagesTable.id, copy));
    if (p.kind === "whiteboard") {
      // As its visitors see it (modules/publishing/share-canvas.ts): only the files the
      // publication serves, cards and links of its own pages.
      const items = await guestBoardItems(b.token, p, new Set(pages.map((x) => x.id)));
      const files = new Map<string, string>();
      const shared = new RegExp(`^/api/share/${b.token.replace(/[^\w-]/g, "")}/files/([\\w-]+)$`);
      const collect = (value: CanvasValue): string[] =>
        isText(value) ? [value] : Array.isArray(value) ? value.flatMap(collect) : isCanvasObject(value) ? Object.values(value).flatMap(collect) : [];
      for (const raw of items.values())
        for (const value of collect([raw.src, raw.url, raw.preview, raw.links])) {
          const fid = shared.exec(value)?.[1];
          if (fid && !files.has(value)) files.set(value, await copyFile(`/api/files/${fid}`));
        }
      const doc = new Y.Doc();
      try {
        const map = doc.getMap<Y.Map<unknown>>("items");
        for (const [key, raw] of items) {
          const item = copiedBoardItem(raw, pageIds, files);
          if (item) map.set(key, new Y.Map<unknown>(Object.entries(item)));
        }
        await writeWhiteboard(copy, Y.encodeStateAsUpdate(doc));
      } finally {
        doc.destroy();
      }
      continue;
    }
    if (p.kind === "folder") {
      for (const file of await exportedFiles(p.id)) await copyFile(`/api/files/${file.id}`);
      continue;
    }
    if (p.kind === "notebook") {
      // Its sheets, paper and handwriting, as visitors see them; pictures and
      // PDF backgrounds only those the publication serves.
      for (const file of await all<{ id: string }>("SELECT id FROM files WHERE page_id=? AND deleted_at IS NULL", p.id)) await copyFile(`/api/files/${file.id}`);
      await copyNotebook(p.id, copy, fileIds, user.id);
      // Links on sheets to pages: to the copies, or gone.
      for (const sheet of await notebookSheets(copy))
        if (sheet.links?.some((l) => "page" in l.target))
          await writeSheetMeta(sheet.id, {
            ...sheet,
            links: sheet.links.flatMap((l) => ("page" in l.target ? (pageIds.has(l.target.page) ? [{ ...l, target: { page: pageIds.get(l.target.page)! } }] : []) : [l])),
          });
      continue;
    }
    if (p.kind === "document") {
      const written = await rewriteHtml(
        (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, p.id)).limit(1))[0]?.html || "",
      );
      await orm.update(documentsTable).set({ ...storedDocument(written), generation: id() }).where(eq(documentsTable.page_id, copy));
      continue;
    }
    const [stored] = await orm.select({ fields: databasesTable.fields, views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, p.id)).limit(1);
    // A database page that never got its table (nothing to copy but the page).
    if (!stored) continue;
    // Public properties only, never one the field rules hide from public
    // readers (an AI, progress or time property reading a restricted one).
    const defined: Field[] = JSON.parse(stored.fields);
    const hiddenByRule = publicHiddenFieldIds(defined);
    const fields = defined.filter((f) => publicField(f) && !hiddenByRule.has(f.id));
    const kept = new Set(fields.map((f) => f.id));
    // Layouts may reference removed properties; the copy starts with a table.
    const views: View[] = [
      {
        id: id(),
        name: "Tabelle",
        type: "table",
        filters: [],
        sorts: [],
      },
    ];
    // A flashcard deck keeps its card mapping when every property it
    // reads came along, with a study view (docs/specs/flashcards.md §7.3);
    // nobody's learning state is copied.
    const study = fittingStudySettings((await databaseSettings(p.id)).study, fields);
    if (study) views.unshift({ id: id(), name: ct("Lernen", "Study"), type: "study", filters: [], sorts: [] });
    await orm.update(databasesTable).set({ fields: JSON.stringify(fields), views: JSON.stringify(views) }).where(eq(databasesTable.page_id, copy));
    if (study) await storeSettings(copy, { ...(await databaseSettings(copy)), study });
    // Raw: whole records (SELECT *), read as a Row for ensureRowDocument.
    for (const row of await all<Omit<Row, "cells"> & { cells: string }>(
      "SELECT * FROM rows WHERE page_id=? AND access!='private' ORDER BY position",
      p.id,
    )) {
      const storedCells: Row["cells"] = JSON.parse(row.cells);
      const cells = Object.fromEntries(Object.entries(storedCells).filter(([key]) => kept.has(key)));
      const document = storedDocument(await rewriteHtml((await ensureRowDocument({ ...row, cells: storedCells })).html));
      const rid = id();
      await orm.insert(rowsTable).values({
        id: rid,
        page_id: copy,
        cells: JSON.stringify(cells),
        position: row.position,
        created_by: user.id,
        updated_by: user.id,
        content: document.html,
        icon: imageFileId(row.icon || "") ? await copyFile(row.icon!) : row.icon || "",
        cover: imageFileId(row.cover || "") ? await copyCover(row.cover!) : row.cover || "",
      });
      await orm.insert(rowDocumentsTable).values({ row_id: rid, ...document, generation: id() });
    }
  }
  await quota();
  return {
    id: pageIds.get(root.id) ?? pageIds.get(copied[0].id)!,
    pages: copied.length,
    // Left out (#1414): shown to the visitor after copying.
    skipped: skipped.map(({ title, kind }) => ({ title, kind })),
  };
}
