import { z } from "zod";
import { purgeRecordInk } from "@/modules/notebooks/page-ink-store";
import { and, eq, isNotNull, lt, sql } from "drizzle-orm";
import { all, audit, one, transaction, daysAgoText, sql as dbSql } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowTrashTable } from "@/modules/platform/db-schema/row-trash";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { HttpError } from "@/modules/platform/http-error";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { pageRole, requireMember, requirePage } from "@/modules/workspaces/permissions";
import { journalLocked, requireUnlocked } from "@/modules/page-locks/page-locks";
import { listRowTrash, purgeTrashedRow, ROW_TRASH_DAYS } from "@/modules/databases/row-trash";
import { expireTrashedFiles, listFileTrash, purgeFiles } from "@/modules/files/file-trash";
import { canManageSpace, purgePages, purgeSpace } from "@/modules/workspaces/workspace-lifecycle";
import type { Identity, Page, Space } from "@/modules/shared/types";
import { filterAsync } from "@/modules/shared/each-async";
import { claimTicketPrefix } from "@/modules/database-model/ticket-refs";
import { mayManageTemplate, templateManageRefusal, TEMPLATE_REFUSALS } from "@/modules/shared/template-rules";

// The trash (#123): pages, spaces, records (modules/databases/row-trash.ts), files
// (modules/files/file-trash.ts, #164) and saved templates stay there for `trashDays()`
// days and are then deleted for good; before that, people delete single entries permanently or empty it.
// Admins set the days in Administration → Grenzen & Aufbewahrung (0 = never).
export async function trashDays() {
  const days = (await instanceSettings()).trashDays;
  return Number.isInteger(days) && days >= 0 ? days : ROW_TRASH_DAYS;
}

const uuid = z.string().uuid();

// May this person delete the trashed page for good? The same right as moving
// it to the trash: edit rights on the page (its space active, so pages of a
// space in the trash go with the space).
async function purgeable(user: Identity, page: Page) {
  if (!page.deleted_at) return false;
  const role = await pageRole(user, page);
  // Not unseen: behind a journal PIN or a protection this session has not
  // opened (#950), as moving it to the trash needed.
  return (role === "editor" || role === "owner") && !(await journalLocked(user, page));
}
// The page with its trashed sub-pages – those this person may delete. Others
// (e.g. sub-pages shared with someone else only) stay in the trash on their own.
async function trashedTree(user: Identity, root: Page) {
  // Raw: WITH RECURSIVE, whole pages (they go to pageRole and purgePages).
  const pages = await all<Page>(
    "WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NOT NULL) SELECT p.* FROM pages p JOIN tree t ON t.id=p.id",
    root.id,
  );
  return await filterAsync(pages, async (p) => p.id === root.id || await purgeable(user, p));
}

// page.restore: the page with its trashed sub-pages – those this person may
// edit (as trashedTree) and that lie behind no journal PIN they have not
// entered. A sub-page left out stays in the trash with everything below it.
// A page that is not in the trash brings back nothing below it (sub-pages
// moved to the trash on their own stay there, also those trashed before it:
// they carry an earlier date).
export async function restoreTrashedPage(user: Identity, input: { pageId?: unknown }) {
  const page = await requirePage(user, uuid.parse(input.pageId), true, true);
  await requireUnlocked(user, page);
  const toTop = () => orm.update(pagesTable).set({ parent_id: null, parent_row_id: null }).where(eq(pagesTable.id, page.id));
  // The parent's row is locked (PostgreSQL): a parent being trashed meanwhile
  // ("Datenbank" on an empty page checks its sub-pages, then trashes the
  // tree) finishes first, and its state is read after that.
  if (
    page.parent_id &&
    (await one<{ deleted_at: string | null }>(`SELECT deleted_at FROM pages WHERE id=?${dbSql.forUpdate()}`, page.parent_id))?.deleted_at
  )
    await toTop();
  // Below a record that is not there (in the trash itself): to the top of
  // the space, as below a trashed page. Restoring the record later leaves
  // it there (modules/databases/record-pages.ts).
  else if (
    page.parent_row_id &&
    // (page_id=NULL matched nothing: no parent page, no record there.)
    (!page.parent_id ||
      !(await orm.select({ x: sql`1` }).from(rowsTable).where(and(eq(rowsTable.id, page.parent_row_id), eq(rowsTable.page_id, page.parent_id))).limit(1)).length)
  )
    await toTop();
  if (!page.deleted_at) return { ok: true };
  const restored = new Set([page.id]);
  let level = [page.id];
  while (level.length) {
    // Raw: whole pages, they go to pageRole.
    const children = await all<Page>(
      `SELECT * FROM pages WHERE parent_id IN (${level.map(() => "?").join(",")}) AND deleted_at IS NOT NULL AND deleted_at>=?`,
      ...level,
      page.deleted_at,
    );
    level = (await filterAsync(
      children.filter((p) => !restored.has(p.id)),
      async (p) => (await purgeable(user, p)) && !(await journalLocked(user, p)),
    )).map((p) => p.id);
    for (const id of level) restored.add(id);
  }
  for (const id of restored) await orm.update(pagesTable).set({ deleted_at: null }).where(eq(pagesTable.id, id));
  // A prefix taken meanwhile by another database: a new one (WEB2).
  for (const id of restored) await claimTicketPrefix(id);
  return { ok: true };
}

// page.purge: one trashed page with its trashed sub-pages. Inside the command
// transaction; uploads are removed once it commits (modules/platform/db.ts).
export async function purgeTrashedPage(user: Identity, input: { pageId?: unknown }) {
  // Raw: a whole page, it goes to pageRole and purgePages.
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", uuid.parse(input.pageId));
  if (!page || !(await pageRole(user, page))) throw new HttpError(404, "Seite nicht gefunden.");
  if (!page.deleted_at)
    throw new HttpError(409, "Die Seite zuerst in den Papierkorb verschieben.");
  await requireUnlocked(user, page);
  if (!(await purgeable(user, page)))
    throw new HttpError(403, "Keine Berechtigung für diese Seite.");
  const pages = await trashedTree(user, page);
  await purgePages(page.workspace_id, pages);
  await audit(user.id, "page.purged", page.id, `${pages.length} ${pages.length === 1 ? "page" : "pages"}`);
  return { ok: true, pages: pages.length };
}

// trash.empty: everything in the workspace's trash this person may delete –
// pages, spaces they manage, records and files; or, with scope "templates", the
// template trash. Nothing of others' private spaces or pages is touched.
export async function emptyTrash(user: Identity, input: { workspaceId?: unknown; scope?: unknown }) {
  const workspaceId = uuid.parse(input.workspaceId);
  const scope = z.enum(["workspace", "templates"]).default("workspace").parse(input.scope);
  await requireMember(user, workspaceId, "editor");
  if (scope === "templates") {
    const templates = await trashedTemplates(user, workspaceId);
    for (const t of templates) {
      await orm.delete(templatesTable).where(eq(templatesTable.id, t.id));
      await purgeTemplateDrafts(t.id);
    }
    await audit(user.id, "trash.emptied", workspaceId, `${templates.length} templates`);
    return { ok: true, templates: templates.length };
  }
  // Raw: whole spaces and pages, they go to canManageSpace, purgeSpace,
  // pageRole and purgePages (here and in trashCounts).
  const spaces = await filterAsync(await all<Space>(
    "SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NOT NULL",
    workspaceId,
  ), async (s) => await canManageSpace(user, s));
  for (const space of spaces) await purgeSpace(space);
  const pages = await filterAsync(await all<Page>(
    "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NOT NULL AND synced=0",
    workspaceId,
  ), async (p) => await purgeable(user, p));
  await purgePages(workspaceId, pages);
  const files = await listFileTrash(user, workspaceId);
  await purgeFiles(files.map((f) => ({ id: f.id, page_id: f.pageId })));
  let records = 0;
  for (const entry of await listRowTrash(user, workspaceId))
    try {
      await purgeTrashedRow(user, { trashId: entry.id });
      records++;
    } catch (error) {
      // Read-only for this person: stays.
      if (!(error instanceof HttpError)) throw error;
    }
  await audit(
    user.id,
    "trash.emptied",
    workspaceId,
    `${pages.length} pages, ${spaces.length} spaces, ${records} records, ${files.length} files`,
  );
  return { ok: true, pages: pages.length, spaces: spaces.length, records, files: files.length };
}

// What the trash holds for this person, for the confirmation of "Empty trash".
export async function trashCounts(user: Identity, workspaceId: string) {
  await requireMember(user, workspaceId);
  const pages = (await filterAsync(await all<Page>(
    "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NOT NULL AND synced=0",
    workspaceId,
  ), async (p) => await purgeable(user, p))).length;
  const spaces = (await filterAsync(await all<Space>(
    "SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NOT NULL",
    workspaceId,
  ), async (s) => await canManageSpace(user, s))).length;
  return {
    pages,
    spaces,
    records: (await listRowTrash(user, workspaceId)).length,
    files: (await listFileTrash(user, workspaceId)).length,
  };
}

// Templates: the same rights as moving one to the template trash
// (modules/shared/template-rules.ts, mayManageTemplate).
const TEMPLATE_ROW = {
  id: templatesTable.id,
  workspace_id: templatesTable.workspace_id,
  visibility: templatesTable.visibility,
  created_by: templatesTable.created_by,
  deleted_at: templatesTable.deleted_at,
  version: templatesTable.version,
};
async function trashedTemplates(user: Identity, workspaceId: string) {
  const role = await requireMember(user, workspaceId, "editor");
  return ((await orm
    .select(TEMPLATE_ROW)
    .from(templatesTable)
    .where(and(eq(templatesTable.workspace_id, workspaceId), isNotNull(templatesTable.deleted_at))))).filter((t) => mayManageTemplate(user, role, t, workspaceId));
}
// template.purge: one template from the template trash, with its stored files.
export async function purgeTemplate(user: Identity, input: { workspaceId?: unknown; templateId?: unknown; version?: unknown }) {
  const workspaceId = uuid.parse(input.workspaceId);
  const role = await requireMember(user, workspaceId, "editor");
  const [template] = (await orm
    .select(TEMPLATE_ROW)
    .from(templatesTable)
    .where(and(eq(templatesTable.id, uuid.parse(input.templateId)), eq(templatesTable.workspace_id, workspaceId)))
    .limit(1));
  if (!template || (template.visibility === "private" && template.created_by !== user.id))
    throw new HttpError(404, "Vorlage fehlt.");
  const refusal = templateManageRefusal(user, role, template, workspaceId);
  if (refusal) throw new HttpError(403, TEMPLATE_REFUSALS[refusal]);
  if (!template.deleted_at)
    throw new HttpError(409, "Die Vorlage zuerst in den Papierkorb verschieben.");
  if (input.version !== undefined && input.version !== template.version)
    throw new HttpError(409, "Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.");
  await orm.delete(templatesTable).where(eq(templatesTable.id, template.id));
  // Drafts of its content (#461) go with it.
  await purgeTemplateDrafts(template.id);
  return { ok: true };
}

// Retention: run by the retention worker (modules/documents/version-history.ts). Spaces,
// pages, records, files and templates longer than `days` in the trash go for good.
// Each workspace in a transaction of its own.
export async function expireTrash(days?: number) {
  if (days === undefined) days = await trashDays();
  const result = { pages: 0, spaces: 0, records: 0, templates: 0, files: 0 };
  if (!(days > 0)) return result;
  const cutoff = daysAgoText(days);
  // Raw: whole spaces and pages, they go to purgeSpace and purgePages.
  for (const space of await all<Space>(
    "SELECT * FROM spaces WHERE deleted_at IS NOT NULL AND deleted_at<?",
    cutoff,
  ))
    await transaction(async () => {
      await purgeSpace(space);
      await audit("", "space.expired", space.id, `trash older than ${days} days`);
      result.spaces++;
    });
  const expired = await all<Page>(
    `SELECT p.* FROM pages p JOIN spaces s ON s.id=p.space_id
     WHERE p.deleted_at IS NOT NULL AND p.deleted_at<? AND s.deleted_at IS NULL`,
    cutoff,
  );
  const byWorkspace = new Map<string, Page[]>();
  for (const page of expired)
    byWorkspace.set(page.workspace_id, [...(byWorkspace.get(page.workspace_id) || []), page]);
  for (const [workspaceId, pages] of byWorkspace)
    await transaction(async () => {
      await purgePages(workspaceId, pages);
      await audit("", "trash.expired", workspaceId, `${pages.length} pages older than ${days} days`);
      result.pages += pages.length;
    });
  await transaction(async () => {
    result.files = await expireTrashedFiles(cutoff);
    if (result.files) await audit("", "files.expired", "", `${result.files} files older than ${days} days`);
    result.records = await changes(orm.delete(rowTrashTable).where(lt(rowTrashTable.deleted_at, cutoff)));
    // The handwriting of records gone for good (#812), however they went.
    await purgeRecordInk();
    result.templates = await changes(orm.delete(templatesTable).where(and(isNotNull(templatesTable.deleted_at), lt(templatesTable.deleted_at, cutoff))));
  });
  return result;
}

// Drafts of template contents (#461, modules/templates/template-drafts.ts):
// pages marked with pages.template_draft, private to whoever opened them.
const TEMPLATE_DRAFT_DAYS = 7;

// The draft with every page below it (sub-pages made inside it, in the trash
// or not): they are as private as the draft and go with it. Raw: WITH RECURSIVE.
async function draftTree(page: Page) {
  return await all<Page>(
    "WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id) SELECT p.* FROM pages p JOIN tree t ON t.id=p.id",
    page.id,
  );
}
export async function purgeTemplateDraft(page: Page) {
  await purgePages(page.workspace_id, await draftTree(page));
}

// The drafts of a template deleted for good (template.purge, trash.empty).
async function purgeTemplateDrafts(templateId: string) {
  // Raw: read as a Page.
  for (const page of await all<Page>("SELECT * FROM pages WHERE template_draft=?", templateId))
    if (await pageExists(page.id)) await purgeTemplateDraft(page);
}

// Whether the page is still there (an earlier draft's purge may have taken it).
async function pageExists(pageId: string) {
  return (await orm.select({ one: sql`1` }).from(pagesTable).where(eq(pagesTable.id, pageId)).limit(1)).length > 0;
}

// Retention (modules/documents/version-history.ts): drafts nobody touched for `days`, and
// those of templates deleted for good. Each in a transaction of its own.
export async function expireTemplateDrafts(days = TEMPLATE_DRAFT_DAYS) {
  // Raw: read as a Page.
  const stale = await all<Page>(
    "SELECT * FROM pages WHERE template_draft IS NOT NULL AND (updated_at<? OR NOT EXISTS(SELECT 1 FROM templates t WHERE t.id=pages.template_draft))",
    daysAgoText(days),
  );
  let removed = 0;
  for (const page of stale)
    await transaction(async () => {
      if (!(await pageExists(page.id))) return;
      await purgeTemplateDraft(page);
      await audit("", "template.draft.expired", page.id, page.template_draft || "");
      removed++;
    });
  return removed;
}
