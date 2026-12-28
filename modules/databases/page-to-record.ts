// Moves a document page into a database: the page becomes a record with the
// same content, files, comments and versions. Links to the page are
// rewritten to the record, sub-pages become the record's sub-pages (#231;
// in another space they move up to the page's parent), and
// sharing that only applied to the page (grants, share links, publication)
// ends; the record follows the database's permissions. The old page goes
// to the trash, so nothing is lost if the move was a mistake. Its property
// values go into the database's properties of the same name, and what does
// not fit stays as text (#1098, modules/databases/page-to-record-values.ts).
//
// Other kinds of pages (#905):
// - a file page (a document that is only its file, modules/databases/file-pages.ts) goes
//   the same way, but its file goes into a Files property of the database
//   (modules/databases/file-records.ts: chosen, the only one, or a new one); the file
//   keeps its id and bytes. The block the page showed it with – a picture,
//   a PDF, a player or another card – also opens the record's document
//   (#930), the same node with the same file: two references to one stored
//   file, no copy and no second upload. A file the page showed only as a
//   link stays in the Files property alone (that property is the link),
// - a whiteboard, notebook, journal, dashboard or workflow stays a page: a
//   new record with its title and icon gets it as its sub-page (with its
//   own sub-pages, comments, favourites and links), and the sharing of the
//   page ends as above,
// - a database cannot go into a database.
// The record is made by row.create for those two (rights, the default
// record template, defaults), in the same transaction.
import { z } from "zod";
import { aliasField, pageAliases } from "@/modules/shared/aliases";
import { Transform } from "@tiptap/pm/transform";
import type { Node as PMNode } from "@tiptap/pm/model";
import { all, id, inSavepoint, one, run, nowText, sql } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { rewriteDocument } from "@/modules/document-model/document-rewrite";
import { htmlState } from "@/modules/document-model/document-server";
import { versionHtml } from "@/modules/document-model/version-payload";
import { selectedRowTemplate } from "./row-documents";
import { fillTemplateCells } from "./record-template-apply";
import { rowCreated } from "./record-hooks";
import { autoDatabaseSnapshot } from "./database-operations";
import { captureTargets } from "@/modules/databases/capture-targets";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { hiddenFieldsFor, readOnlyFieldIds, stripCells, unwritableFieldIds } from "@/modules/record-access/field-access";
import { pageTagNames } from "./tag-resolve";
import { isTagField } from "@/modules/shared/tag-field";
import { findAsync, mapAsync } from "@/modules/shared/each-async";
import { dropLiveProjectionsOfRoot } from "@/modules/document-model/shared-live";
import { withDefaults } from "@/modules/database-model/field-defaults";
import { moveSurfaces } from "@/modules/document-model/page-ink-surfaces";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { fileIdOf } from "@/modules/database-model/file-cells";
import { createFileRecord, documentBlocks, fileFieldOptions, type FileFieldChoice } from "@/modules/databases/file-records";
import type { FileBlock } from "@/modules/files/file-blocks";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { addOptions, matchForDatabase, rewriteRecordDocument, valuesPreview } from "./page-to-record-values";
import { foldName } from "@/modules/shared/fold-name";

// What a page becomes: a record with its text ("document"), a record with
// its file in a Files property ("file"), or a record above it ("subpage").
export type ToRecordMode = "document" | "file" | "subpage";
const linkHref = z.string();

// The one file of a page made from a file: its block (a picture, a PDF or
// another card, or a link to the file) and nothing else but empty lines.
export function soleFileId(html: string): string | null {
  if (!html.includes("/api/files/")) return null;
  let found: string | null = null;
  for (const node of documentBlocks(html)) {
    const ref = fileOfNode(node);
    if (ref) {
      if (found) return null;
      found = ref;
    } else if (!(node.type === "paragraph" && !node.content?.length)) return null;
  }
  return found;
}
function fileOfNode(node: FileBlock): string | null {
  if (node.type === "image" || node.type === "media") return fileIdOf(String(node.attrs?.src ?? "")) ?? null;
  if (node.type === "paragraph" && node.content?.length === 1) {
    const text = node.content[0];
    const link = text.marks?.find((m) => m.type === "link");
    if (text.type === "text" && link) return fileIdOf(String(link.attrs?.href ?? "")) ?? null;
  }
  return null;
}
// The block a file page shows its file with, when the editor has one for
// it (#930): a picture, or a media card (PDF, player, 3D, HTML, table,
// Office). A plain link is not such a block.
export function shownFileBlock(html: string): FileBlock | null {
  for (const node of documentBlocks(html))
    if ((node.type === "image" || node.type === "media") && fileOfNode(node)) return node;
  return null;
}
async function pageFile(page: Page) {
  if (page.kind !== "document") return null;
  const doc = await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.id);
  const fid = soleFileId(doc?.html || "");
  if (!fid) return null;
  const file = await one<{ id: string; name: string; mime: string }>("SELECT id,name,mime FROM files WHERE id=? AND page_id=? AND deleted_at IS NULL", fid, page.id);
  return file ? { ...file, block: shownFileBlock(doc!.html) } : null;
}
// The checks and what the move changes for one page, without the
// databases it can go into (the same for every page of a workspace).
async function pagePlan(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId, true);
  await requireUnlocked(user, page);
  if (page.kind === "database") throw new HttpError(400, "Eine Datenbank lässt sich nicht in eine Datenbank verschieben.");
  if (page.synced || page.journal_date)
    throw new HttpError(400, "Synchronisierte Blöcke und Journaltage lassen sich nicht in eine Datenbank verschieben.");
  // A locked page stays as it is (as for page.move).
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  if (await isEncryptedPage(page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  const file = await pageFile(page);
  const mode: ToRecordMode = page.kind !== "document" ? "subpage" : file ? "file" : "document";
  const count = async (sql: string, ...args: string[]) => (await one<{ n: number }>(sql, ...args))!.n;
  return {
    page,
    subpages: await count("SELECT COUNT(*) n FROM pages WHERE parent_id=? AND deleted_at IS NULL AND synced=0", page.id),
    grants: await count("SELECT COUNT(*) n FROM grants WHERE resource_id=?", page.id),
    shareLinks: (await count(
      "SELECT COUNT(*) n FROM share_links WHERE root_id=?",
      page.id,
    )) + (await count("SELECT COUNT(DISTINCT token) n FROM share_link_pages WHERE page_id=? AND token NOT IN (SELECT token FROM share_links WHERE root_id=?)", page.id, page.id)),
    published: !!(await one("SELECT 1 FROM publications WHERE page_id=?", page.id)) || !!page.public_token,
    comments: await count("SELECT COUNT(*) n FROM comments WHERE page_id=? AND row_id IS NULL", page.id),
    versions: await count("SELECT COUNT(*) n FROM snapshots WHERE page_id=?", page.id),
    mode,
    // `shown`: the record's document shows the file too (#930).
    file: file ? { id: file.id, name: file.name, mime: file.mime, shown: !!file.block } : null,
    block: file?.block ?? null,
  };
}
type Databases = Awaited<ReturnType<typeof captureTargets>>["databases"];
// For a file: the Files properties of each database it can go into.
async function withFileFields(user: Identity, databases: Databases) {
  return await mapAsync(databases, async (d) => ({ ...d, ...(await fileFieldOptions(user, (await one<Page>("SELECT * FROM pages WHERE id=?", d.id))!)) }));
}

// The plans without the file block itself: it stays on the server.
const withoutBlock = ({ block: _block, ...plan }: Awaited<ReturnType<typeof pagePlan>>) => plan;
// What the move changes, for the confirmation.
export async function pageToRecordPlan(user: Identity, pageId: string) {
  const plan = withoutBlock(await pagePlan(user, pageId));
  const databases = (await captureTargets(user, plan.page.workspace_id)).databases;
  return { ...plan, workspaceId: plan.page.workspace_id, databases: plan.mode === "file" ? await withFileFields(user, databases) : databases };
}

// Several pages at once (#926), for one confirmation: what each one
// changes, the pages that cannot go (with the reason; the title only of a
// page the person may read) and the databases. All pages of one workspace,
// up to PAGES_BULK_MAX (checked by the command).
const SKIPPABLE = [400, 403, 404, 409, 423];
// With `databaseId`: also which property values of the pages that
// database takes and which do not fit (#1098), by name.
export async function pagesToRecordsPlan(user: Identity, workspaceId: string, pageIds: string[], databaseId?: string) {
  const movable: Page[] = [];
  const pages: (Omit<Awaited<ReturnType<typeof pagePlan>>, "page" | "block"> & { id: string; title: string; kind: string })[] = [];
  const refused: { id: string; title: string | null; status: number; reason: string }[] = [];
  for (const pageId of pageIds) {
    try {
      const { page, ...plan } = withoutBlock(await pagePlan(user, pageId));
      if (page.workspace_id !== workspaceId) throw new HttpError(400, "Seiten aus einem anderen Arbeitsbereich.");
      pages.push({ ...plan, id: page.id, title: page.title, kind: page.kind });
      movable.push(page);
    } catch (error) {
      if (!(error instanceof HttpError) || !SKIPPABLE.includes(error.status)) throw error;
      let title: string | null;
      try {
        const readable = await requirePage(user, pageId);
        title = readable.workspace_id === workspaceId ? readable.title : null;
      } catch {
        title = null;
      }
      refused.push({ id: pageId, title, status: error.status, reason: error.message });
    }
  }
  const databases = (await captureTargets(user, workspaceId)).databases;
  const target = databaseId && databases.some((d) => d.id === databaseId) ? await requirePage(user, databaseId, true) : null;
  return {
    pages,
    refused,
    databases: pages.some((p) => p.mode === "file") ? await withFileFields(user, databases) : databases,
    ...(!!target && { properties: await valuesPreview(user, movable, target) }),
  };
}

// Converts several pages (#926) in the command's transaction, one by one
// with the single conversion and its checks, each in a savepoint: a page
// that cannot go (no edit rights, locked, behind a journal PIN, encrypted,
// a database or journal day, a file without a Files property) is rolled
// back and reported in `skipped`, the others are converted. The database
// is checked once for all. A page below another selected one is converted
// too: its ancestor took it along, and it is still a page.
export async function pagesToRecords(user: Identity, workspaceId: string, pageIds: string[], databaseId: string, choice: FileFieldChoice = {}) {
  const database = await requirePage(user, databaseId, true);
  const databases = (await captureTargets(user, workspaceId)).databases;
  if (database.workspace_id !== workspaceId || !databases.some((d) => d.id === database.id)) throw new HttpError(400, "In diese Datenbank kann nicht verschoben werden.");
  if (await isEncryptedPage(database)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  const records: { pageId: string; rowId: string; mode: ToRecordMode }[] = [];
  const skipped: { pageId: string; status: number; reason: string }[] = [];
  const publish: (() => void)[] = [];
  for (const pageId of pageIds) {
    try {
      const moved = await inSavepoint(async () => await pageToRecord(user, pageId, databaseId, choice, databases));
      records.push({ pageId, rowId: moved.result.rowId, mode: moved.mode });
      publish.push(...moved.publish);
    } catch (error) {
      if (!(error instanceof HttpError) || !SKIPPABLE.includes(error.status)) throw error;
      skipped.push({ pageId, status: error.status, reason: error.message });
    }
  }
  return { result: { id: database.id, records, skipped }, publish };
}

// The page's aliases and tags as cells of a new record: into the aliases
// property and the first tag-backed property the person may change.
async function metaCells(user: Identity, database: Page, fields: Field[], page: Page) {
  const cells: Row["cells"] = {};
  const unwritable = await unwritableFieldIds(user, database, fields);
  const aliasProperty = aliasField(fields);
  if (aliasProperty && !unwritable.has(aliasProperty.id) && pageAliases(page).length) cells[aliasProperty.id] = pageAliases(page);
  const tagged = await pageTagNames(page.id);
  const hidden = await hiddenFieldsFor(user, database, fields);
  const tagProperty = fields.find((f) => isTagField(f) && !unwritable.has(f.id) && !hidden.has(f.id));
  if (tagProperty && tagged.length) cells[tagProperty.id] = tagged.slice(0, 100);
  return cells;
}

// The page's property values (#1098) over `cells`; lists (tags) add up.
// `over`: the values win over the template's (else the cells win).
function withValues(values: Row["cells"], cells: Row["cells"], over = false) {
  const out = over ? { ...cells, ...values } : { ...values, ...cells };
  for (const [key, value] of Object.entries(values)) {
    const other = cells[key];
    if (!Array.isArray(value) || !Array.isArray(other) || over) continue;
    const names = value.flatMap((w) => z.string().safeParse(w).data ?? []).map(foldName);
    const added = other.filter((v) => {
      const name = z.string().safeParse(v);
      return !name.success || !names.includes(foldName(name.data));
    });
    out[key] = [...value, ...added].slice(0, 100);
  }
  return out;
}

// Sharing set on the page kept applying to its sub-pages: it becomes theirs,
// so that the move neither opens them to more people nor closes them.
async function grantsToSubPages(page: Page) {
  for (const child of await all<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND synced=0", page.id))
    await run(
      `INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id)
       SELECT ?,g.user_id,g.group_id,g.role,'page',g.workspace_id FROM grants g WHERE g.resource_id=? AND g.resource_kind='page' AND g.workspace_id=?
       AND NOT EXISTS (SELECT 1 FROM grants c WHERE c.resource_id=? AND c.user_id IS NOT DISTINCT FROM g.user_id AND c.group_id IS NOT DISTINCT FROM g.group_id)`,
      child.id,
      page.id,
      page.workspace_id,
      child.id,
    );
}
// Sharing of the page itself ends; what is below the database follows it.
async function endPageSharing(page: Page) {
  await run("DELETE FROM grants WHERE resource_id=?", page.id);
  await run("DELETE FROM share_link_pages WHERE page_id=?", page.id);
  await dropLiveProjectionsOfRoot(page.id);
  await run("DELETE FROM share_links WHERE root_id=?", page.id);
  await run("DELETE FROM publication_pages WHERE page_id=? OR root_id=?", page.id, page.id);
  await run("DELETE FROM publications WHERE page_id=?", page.id);
  await run("UPDATE pages SET public_token=NULL WHERE id=?", page.id);
}

// A file page or another kind of page (#905): the record by row.create.
async function recordFor(
  user: Identity,
  database: Page,
  page: Page,
  file: { id: string; name: string; block: FileBlock | null } | null,
  choice: FileFieldChoice,
  values: Row["cells"] = {},
) {
  const fields: Field[] = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", database.id))!.fields);
  const extra = withValues(values, await metaCells(user, database, fields, page));
  let rid: string;
  if (file) {
    // The file now belongs to the database (before the record names it).
    await run("UPDATE files SET page_id=? WHERE page_id=?", database.id, page.id);
    rid = (await createFileRecord(user, database, file, choice, page.title, extra)).rowId;
  } else {
    const command = registeredCommandRunner();
    const titleId = fields[0]?.id || "title";
    const created = await command(user, { action: "row.create", pageId: database.id, cells: { ...extra, [titleId]: page.title } }, true);
    rid = z.object({ id: z.string() }).parse(created).id;
  }
  // Its icon and cover; the page's author is the record's creator.
  await run(
    "UPDATE rows SET icon=?,cover=?,created_by=? WHERE id=?",
    page.icon && page.icon !== "file" ? page.icon : "",
    page.cover || "",
    page.created_by || user.id,
    rid,
  );
  return rid;
}

const address = /^(.*#page=)([0-9a-f-]{36})((?:&block=[\w-]{1,64})?)$/i;
// Changes the href of link marks and page link chips (page and record
// links, @ links); `href`
// returns the new address or null to keep a link as it is.
export function relinkDocument(doc: PMNode, href: (current: string) => string | null) {
  const changes: { from: number; to: number; href: string; mark: PMNode["marks"][number] }[] = [];
  // Page links as chips (#466): their own address.
  const chips: { pos: number; node: PMNode; href: string }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "pageLink") {
      const current = linkHref.safeParse(node.attrs.href);
      const next = current.success ? href(current.data.trim()) : null;
      if (next !== null) chips.push({ pos, node, href: next });
      return false;
    }
    if (!node.isText) return true;
    for (const mark of node.marks) {
      if (mark.type.name !== "link") continue;
      const current = linkHref.safeParse(mark.attrs.href);
      if (!current.success) continue;
      const next = href(current.data.trim());
      if (next !== null) changes.push({ from: pos, to: pos + node.nodeSize, href: next, mark });
    }
    return false;
  });
  if (!changes.length && !chips.length) return null;
  const tr = new Transform(doc);
  for (const chip of chips) tr.setNodeMarkup(chip.pos, undefined, { ...chip.node.attrs, href: chip.href }, chip.node.marks);
  for (const change of changes)
    tr.removeMark(change.from, change.to, change.mark).addMark(change.from, change.to, change.mark.type.create({ ...change.mark.attrs, href: change.href }));
  return tr.doc;
}
// Links to the page (not to one of its records) now point to the record.
function relinked(doc: PMNode, pageId: string, target: string) {
  return relinkDocument(doc, (href) => {
    const match = address.exec(href);
    // A block link (#88) keeps its block: it moves along into the record.
    return match && match[2] === pageId ? `${match[1]}${target}${match[3]}` : null;
  });
}

export async function pageToRecord(
  user: Identity,
  pageId: string,
  databaseId: string,
  choice: FileFieldChoice = {},
  // The databases the person may write to, when known (several pages).
  known?: Databases,
) {
  const plan = await pagePlan(user, pageId);
  const page = plan.page;
  const database = await requirePage(user, databaseId, true);
  const databases = known ?? (await captureTargets(user, page.workspace_id)).databases;
  if (!databases.some((d) => d.id === database.id) || database.workspace_id !== page.workspace_id)
    throw new HttpError(400, "In diese Datenbank kann nicht verschoben werden.");
  if (await isEncryptedPage(database)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  // Its property values (#1098), matched before anything moves.
  const { match, list } = await matchForDatabase(user, page, database);
  // Runs inside the command's transaction; the updates for open editors go
  // out once it is stored.
  const publish: (() => void)[] = [];
  if (plan.mode === "subpage") {
    await autoDatabaseSnapshot(user, database);
    // New select options for the values (#1098).
    await addOptions(database, match.options);
    // The page keeps its own properties; the record gets what fits.
    const rid = await recordFor(user, database, page, null, choice, match.cells);
    // Below the record, with everything below it (page.move: rights, the
    // space's tags and properties mapped or copied); then its own sharing ends.
    const command = registeredCommandRunner();
    await command(user, { action: "page.move", pageId: page.id, targetId: database.id, placement: "inside", parentRowId: rid, meta: "auto" }, true);
    await grantsToSubPages(page);
    await endPageSharing(page);
    return { result: { id: database.id, rowId: rid, pageId: page.id }, publish, mode: plan.mode };
  }
  const rowId = await (async () => {
    await autoDatabaseSnapshot(user, database);
    // New select options for the values (#1098).
    await addOptions(database, match.options);
    // A file record's document opens with the page's file block (#930).
    const rid =
      plan.mode === "file"
        ? await recordFor(user, database, page, plan.file && { ...plan.file, block: plan.block }, choice, match.cells)
        : await documentRecord(user, database, page, match.cells);
    // Without the carried list; what did not fit stays as text (#1098).
    const rewritten = await rewriteRecordDocument(user, database, rid, plan.mode === "document" && list, match.unmatched);
    if (rewritten) publish.push(rewritten.publish);
    await afterRecord(user, database, page, rid, publish);
    if (plan.mode === "document") await rowCreated(user, database, rid);
    return rid;
  })();
  return { result: { id: database.id, rowId }, publish, mode: plan.mode };
}

// A document page: the record with its text, cells as the default record
// template has them.
async function documentRecord(user: Identity, database: Page, page: Page, values: Row["cells"] = {}) {
  {
    const fields: Field[] = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", database.id))!.fields);
    const template = await selectedRowTemplate(database.id, undefined);
    // Only properties this person may change (modules/record-access/field-access.ts).
    const fromTemplate: Row["cells"] = template ? stripCells(JSON.parse(template.cells), await unwritableFieldIds(user, database, fields)) : {};
    const titleId = fields[0]?.id || "title";
    fromTemplate[titleId] = page.title;
    // Placeholders in the template's text properties get this record's values.
    const cells = withValues(values, await fillTemplateCells(database, fromTemplate, Object.keys(fromTemplate).filter((k) => k !== titleId), user), true);
    // The page's aliases go to the aliases property, when the database has one.
    const aliasProperty = aliasField(fields);
    if (aliasProperty && pageAliases(page).length) cells[aliasProperty.id] = pageAliases(page);
    // The page's tags go to the database's (first) tag-backed property the
    // person may change (#79).
    const tagged = await pageTagNames(page.id);
    const tagProperty = await findAsync(fields, async (f) => isTagField(f) && !(await readOnlyFieldIds(user, database, fields)).includes(f.id) && !(await hiddenFieldsFor(user, database, fields)).has(f.id));
    if (tagProperty && tagged.length) {
      const tags = cells[tagProperty.id];
      const current = Array.isArray(tags) ? tags : [];
      cells[tagProperty.id] = [...current, ...tagged.filter((n) => !current.some((c) => c.toLocaleLowerCase() === n.toLocaleLowerCase()))].slice(0, 100);
    }
    const doc = await one<{ state: Uint8Array | null; html: string; generation: string | null }>("SELECT state,html,generation FROM documents WHERE page_id=?", page.id);
    const html = doc?.html || "";
    const rid = id();
    await run(
      `INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,content,icon,cover)
       VALUES(?,?,?,?,?,?,?,?,?)`,
      rid,
      database.id,
      // Properties without a value get their default (#411); the page's
      // author is the record's creator.
      JSON.stringify(withDefaults(fields, cells, { creator: page.created_by || user.id })),
      Date.now(),
      page.created_by,
      user.id,
      html,
      page.icon && page.icon !== "file" ? page.icon : "",
      page.cover || "",
    );
    await run(
      "INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)",
      rid,
      doc?.state || htmlState(html),
      html,
      // The same generation keeps text comments anchored.
      doc?.generation || id(),
    );
    return rid;
  }
}

// What follows the content into the record, for documents and file pages.
async function afterRecord(user: Identity, database: Page, page: Page, rid: string, publish: (() => void)[]) {
  {
    // Files stay the same files; they now belong to the database.
    await run("UPDATE files SET page_id=? WHERE page_id=?", database.id, page.id);
    // Its drawing blocks become the record's (#812).
    await moveSurfaces({ page: page.id, row: "" }, { page: database.id, row: rid });
    // Comments, text comments, tasks and notifications follow the content.
    for (const table of ["comments", "inline_threads", "shared_comments", "doc_tasks", "notifications"])
      await run(`UPDATE ${table} SET page_id=?,row_id=? WHERE page_id=? AND row_id IS NULL`, database.id, rid, page.id);
    // The page's versions become versions of the record. A page version may
    // have only its HTML (one saved before the editor first stored the text,
    // documents.state NULL); a record version needs both, so the state is
    // made from the HTML, as restoring the page version would.
    for (const snapshot of await all<{ state: Uint8Array | null; html: string | null; html_gzip: Uint8Array | null; created_by: string | null; created_at: string; kind: string }>(
      "SELECT state,html,html_gzip,created_by,created_at,kind FROM snapshots WHERE page_id=? ORDER BY created_at,seq",
      page.id,
    )) {
      const html = versionHtml(snapshot);
      await run(
        "INSERT INTO row_snapshots(id,row_id,state,html,created_by,created_at,kind) VALUES(?,?,?,?,?,?,?)",
        id(),
        rid,
        snapshot.state || htmlState(html),
        html,
        snapshot.created_by,
        snapshot.created_at,
        snapshot.kind,
      );
    }
    // Favourites become record favourites.
    await run("INSERT INTO row_favorites(user_id,row_id,page_id) SELECT user_id,?,? FROM favorites WHERE page_id=? ON CONFLICT DO NOTHING", rid, database.id, page.id);
    await run("DELETE FROM favorites WHERE page_id=?", page.id);
    // Sub-pages go along; synced blocks of the text go with it into the database.
    // Sharing set on the page kept applying to them: it stays theirs, so that
    // moving up neither opens them to more people nor closes them.
    await grantsToSubPages(page);
    // In the database's space they stay below it – as the record's
    // sub-pages (#231); elsewhere they move up to the page's parent.
    if (database.space_id === page.space_id)
      await run("UPDATE pages SET parent_id=?,parent_row_id=? WHERE parent_id=? AND synced=0", database.id, rid, page.id);
    else
      await run("UPDATE pages SET parent_id=?,parent_row_id=? WHERE parent_id=? AND synced=0", page.parent_id, page.parent_row_id ?? null, page.id);
    await run("UPDATE pages SET parent_id=? WHERE parent_id=? AND synced=1", database.id, page.id);
    // Sharing of the page ends; the record follows the database.
    await endPageSharing(page);
    await run("DELETE FROM page_follows WHERE page_id=?", page.id);
    await run("UPDATE pages SET deleted_at=?,public_token=NULL WHERE id=?", nowText(), page.id);
    // Links to the page in all texts of the workspace point to the record.
    const target = `${database.id}&row=${rid}`;
    for (const source of [
      ...await all<{ page_id: string; row_id: null }>(
        `SELECT d.page_id,NULL row_id FROM documents d JOIN pages p ON p.id=d.page_id
         WHERE p.workspace_id=? AND p.id!=? AND ${sql.instr("d.html", "?")}>0`,
        page.workspace_id,
        page.id,
        page.id,
      ),
      ...await all<{ page_id: string; row_id: string }>(
        `SELECT r.page_id,r.id row_id FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id
         WHERE p.workspace_id=? AND ${sql.instr("d.html", "?")}>0`,
        page.workspace_id,
        page.id,
      ),
    ]) {
      const result = await rewriteDocument(source.page_id, source.row_id, user.id, (d) => relinked(d, page.id, target));
      if (result) publish.push(result.publish);
    }
  }
}
