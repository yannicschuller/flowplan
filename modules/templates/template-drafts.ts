// Editing the content of a saved page template (#461). Record templates
// open as a record and are saved back over the template ("Bearbeiten",
// modules/databases/ui/row-document.tsx); saved page templates work the same way with
// a page:
//
// - "template.draft" opens a draft: a page made from the template in its
//   space (a template of the whole workspace: in a space the person may
//   write in), marked with pages.template_draft (schema 130). Only the
//   person who opened it reads it (modules/workspaces/permissions.ts), so it shows nowhere
//   for others – not in the sidebar, search, links or exports – and not in
//   the opener's sidebar or search either (modules/app-shell/ui/workspace-app.tsx,
//   modules/search/search-index.ts). Opening it again resumes the same draft.
// - "template.content" writes a page's content into the template: the draft
//   ("Vorlage speichern") or any other page of the same kind ("Aus Seite
//   ersetzen …"). Same rules as template.save: own copies of the files, the
//   space's or the workspace's tags and properties, the size limits. The
//   draft goes with it.
// - "template.draft.discard" throws a draft away.
// - Drafts left alone for TEMPLATE_DRAFT_DAYS go by themselves
//   (expireTemplateDrafts() in modules/documents/trash.ts, the retention worker), as do the drafts of a
//   template deleted for good.
//
// Who may: whoever manages the template (modules/shared/template-rules.ts).
// Pages made from the template earlier are never changed.
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { templateFilesTable } from "@/modules/platform/db-schema/template-files";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { HttpError } from "@/modules/platform/http-error";
import { requireMember, requirePage } from "@/modules/workspaces/permissions";
import { createPage } from "@/modules/workspaces/seed";
import { requirePlaintextSpace } from "@/modules/auth/e2ee-server";
import { purgeTemplateDraft } from "@/modules/documents/trash";
import { quotaCheckpoint } from "@/modules/instance/workspace-quota";
import { captureTemplateFiles } from "./template-files";
import {
  applyPageTemplate,
  requireTemplate,
  requireTemplateSpace,
  stripSpaceRefs,
  templateSpaceRefs,
  type PageTemplate,
} from "./page-templates";
import { MAX_TEMPLATE_PAYLOAD, spaceRefsMessage, templateManageRefusal, TEMPLATE_REFUSALS } from "@/modules/shared/template-rules";
import type { Identity, Page } from "@/modules/shared/types";

const uuid = z.string().uuid();
type DraftCommand = {
  workspaceId?: unknown;
  templateId?: unknown;
  version?: unknown;
  spaceId?: unknown;
  pageId?: unknown;
  spaceMeta?: unknown;
};
// The kinds a template's content can be edited of: those template.save makes.
const EDITABLE_KINDS = new Set(["document", "database", "notebook"]);

// The template whose content this person may change: one they manage, not
// one in the trash.
export async function requireEditableTemplate(user: Identity, workspaceId: string, templateId: DraftCommand["templateId"], version?: DraftCommand["version"]) {
  const template = await requireTemplate(user, templateId, workspaceId, true);
  const role = await requireMember(user, workspaceId, "editor");
  const refusal = templateManageRefusal(user, role, template, workspaceId);
  if (refusal) throw new HttpError(403, TEMPLATE_REFUSALS[refusal]);
  if (template.deleted_at) throw new HttpError(409, "Vorlage zuerst wiederherstellen.");
  if (version !== undefined && version !== template.version)
    throw new HttpError(409, "Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.");
  if (!EDITABLE_KINDS.has(template.kind))
    throw new HttpError(409, "Der Inhalt dieser Vorlage lässt sich nicht bearbeiten.");
  return template;
}

// "template.draft": { workspaceId, templateId, spaceId? } – the draft of the
// template, a new one or the one this person opened before. `spaceId` is
// where a template of the whole workspace opens (one the person may write
// in); a space's template opens in its space.
export async function openTemplateDraft(user: Identity, input: DraftCommand) {
  const workspaceId = uuid.parse(input.workspaceId);
  const template = await requireEditableTemplate(user, workspaceId, input.templateId, input.version);
  // Raw: read as a Page.
  const existing = await one<Page>(
    "SELECT * FROM pages WHERE template_draft=? AND created_by=? AND workspace_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1",
    template.id,
    user.id,
    workspaceId,
  );
  if (existing) return { id: existing.id, resumed: true };
  const spaceId = template.space_id ?? (input.spaceId ? uuid.parse(input.spaceId) : null);
  if (!spaceId) throw new HttpError(400, "Bereich fehlt.");
  await requireTemplateSpace(user, workspaceId, spaceId);
  // Not into an end-to-end encrypted space: the template is plaintext.
  await requirePlaintextSpace({ id: spaceId });
  const pageId = await createPage(workspaceId, spaceId, user.id, template.name.slice(0, 200), template.kind);
  await orm.update(pagesTable).set({ template_draft: template.id }).where(eq(pagesTable.id, pageId));
  const page = await requirePage(user, pageId, true);
  // The template's own space (or the workspace's tags): nothing to map.
  await applyPageTemplate(user, page, template, false);
  return { id: pageId, resumed: false };
}

// The draft this person opened, or a 404 – also for others' drafts (they do
// not see them at all).
async function ownDraft(user: Identity, pageId: string) {
  // Raw: read as a Page.
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!page || !page.template_draft || page.created_by !== user.id)
    throw new HttpError(404, "Entwurf nicht gefunden.");
  return page;
}


// "template.draft.discard": { pageId } – the draft and its files, for good.
export async function discardTemplateDraft(user: Identity, input: DraftCommand) {
  const page = await ownDraft(user, uuid.parse(input.pageId));
  await purgeTemplateDraft(page);
  return { ok: true };
}

// "template.content": { workspaceId, templateId, pageId, version?, spaceMeta? }
// – the page's content (`payload`, built like template.save's) becomes the
// template's. The page must be of the template's kind and, for a space's
// template, in that space; for the whole workspace only the workspace's tags
// and properties go in (409 naming the space's, or `spaceMeta: "remove"`
// leaves them out). The page's files are copied into the template; its
// draft is deleted afterwards. Pages made from the template stay as they are.
export async function replaceTemplateContent(
  user: Identity,
  template: PageTemplate,
  page: Page,
  payload: string,
  input: DraftCommand,
) {
  if (page.workspace_id !== template.workspace_id)
    throw new HttpError(400, "Vorlage muss im Arbeitsbereich liegen.");
  if (page.kind !== template.kind) throw new HttpError(400, "Vorlagentyp passt nicht zur Seite.");
  if (page.template_draft && page.template_draft !== template.id)
    throw new HttpError(409, "Diese Seite ist der Entwurf einer anderen Vorlage.");
  if (template.space_id && page.space_id !== template.space_id)
    throw new HttpError(400, "Eine Vorlage gehört zum Bereich ihrer Seite oder zum ganzen Arbeitsbereich.");
  if (payload.length > MAX_TEMPLATE_PAYLOAD) throw new HttpError(413, "Vorlage zu groß.");
  let stored = payload;
  if (!template.space_id) {
    const refs = await templateSpaceRefs(payload, template.workspace_id, page.space_id);
    if (refs.length && input.spaceMeta !== "remove") throw new HttpError(409, spaceRefsMessage(refs));
    if (refs.length) stored = await stripSpaceRefs(payload, refs);
  }
  // The template keeps only copies of the files its new content refers to.
  await orm.delete(templateFilesTable).where(eq(templateFilesTable.template_id, template.id));
  await orm.update(templatesTable).set({ payload: stored, version: sql`${templatesTable.version} + 1` }).where(eq(templatesTable.id, template.id));
  const quota = await quotaCheckpoint(template.workspace_id);
  await captureTemplateFiles(user, template.id, stored);
  await quota();
  const draft = page.template_draft === template.id && page.created_by === user.id;
  if (draft) await purgeTemplateDraft(page);
  return { ok: true, version: template.version + 1, draftDeleted: draft };
}


// What the page view shows on a draft: the template it belongs to (null:
// not a draft of this person's, or the template is gone).
export type TemplateDraftInfo = { id: string; name: string; version: number; deleted: boolean; workspaceWide: boolean };
export async function templateDraftInfo(user: Identity, page: Page): Promise<TemplateDraftInfo | null> {
  if (!page.template_draft || page.created_by !== user.id) return null;
  // The old row type: a template always has a name.
  const [template] = await orm
    .select({ id: templatesTable.id, name: sql<TemplateDraftInfo["name"]>`${templatesTable.name}`, version: templatesTable.version, deleted_at: templatesTable.deleted_at, space_id: templatesTable.space_id })
    .from(templatesTable)
    .where(eq(templatesTable.id, page.template_draft))
    .limit(1);
  return template ? { id: template.id, name: template.name, version: template.version, deleted: !!template.deleted_at, workspaceWide: !template.space_id } : null;
}

