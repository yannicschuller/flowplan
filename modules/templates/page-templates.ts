import { reconcileTagFields } from "@/modules/databases/tag-fields";
import { reindexRowTasks } from "@/modules/tasks/doc-tasks";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { appearanceSchema, pageIconSchema } from "@/modules/ui/page-appearance";
import { templateCategoryIds, type TemplateCategory } from "@/modules/platform/template-categories";
import { quotaCheckpoint } from "@/modules/instance/workspace-quota";
import { applyAppearance } from "@/modules/document-model/page-covers";
import { remapViewReferences } from "@/modules/database-model/view-references";
import { copiedPickerFilter } from "@/modules/database-model/relation-default-filter";
import { templateFlowlets } from "@/modules/document-model/flowlet-copy";
import { instantiateTemplateFiles } from "./template-files";
import {
  applyPortableMeta,
  canManageTaxonomy,
  cleanOptions,
  contextProperties,
  contextTags,
  convertValue,
  parsePropertyValue,
  portableMetaSchema,
} from "@/modules/documents/page-properties-server";
import { canSeeScopedTemplate, createTemplateCopies, metaPlanInput, resolveTemplatePayload, templateDependencies, type MoveTarget } from "@/modules/documents/meta-scope-server";
import { metaKey, type ForeignMeta, type MetaKind, type MetaPlan } from "@/modules/document-model/meta-scope";
import {
  cleanName,
  isComputedProperty,
  MAX_OPTIONS,
  MAX_PROPERTY_NAME,
  type PagePropertyDef,
  type PortableMeta,
  type TemplatePropertyField,
} from "@/modules/document-model/page-properties";
import { isTagField } from "@/modules/shared/tag-field";
import { foldName } from "@/modules/shared/fold-name";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { FOR_ALL_WORKSPACES, forAllWorkspaces, mayManageTemplate, spaceRefsMessage, templateManageRefusal, TEMPLATE_REFUSALS, TEMPLATE_VISIBILITIES, type TemplateVisibility } from "@/modules/shared/template-rules";
import { z } from "zod";
import { and, eq, getTableColumns, isNotNull, or, sql as dsql } from "drizzle-orm";
import { all, one, run, id, nowText, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowTemplatesTable } from "@/modules/platform/db-schema/row-templates";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { templateFilesTable } from "@/modules/platform/db-schema/template-files";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { twoWayRelationsTable } from "@/modules/platform/db-schema/two-way-relations";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, requireMember, requirePage, spaceRole } from "@/modules/workspaces/permissions";
import { cleanHtml, storedDocument } from "@/modules/document-model/document-server";
import { savedDatabaseTemplateSchema } from "@/modules/databases/saved-database-template";
import { TEMPLATE_UNCARRIED_TYPES } from "@/modules/database-model/record-placeholders";
import { databaseSnapshot } from "@/modules/databases/database-snapshot";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import { readableTemplateCells } from "@/modules/record-access/template-cells";
import {
  relationPairs,
  insertRelationPair,
  initializeRelationPair,
  flushRelationChanges,
  validateRelationGraph,
} from "@/modules/database-model/relation-sync";
import { formConfigSchema } from "@/modules/database-model/form-settings";
import { importNotebook, notebookArchiveSchema } from "@/modules/notebooks/notebook";
import type { Identity, Page, Field, Row, Space } from "@/modules/shared/types";
import { filterAsync, flatMapAsync, mapAsync } from "@/modules/shared/each-async";
import { personCell, personIds } from "@/modules/database-model/person-values";
import { claimTicketPrefix } from "@/modules/database-model/ticket-refs";
import { databaseSettings, storeSettings } from "@/modules/databases/database-settings-store";
import { fittingStudySettings } from "@/modules/shared/study-schema";
import { fittingVocabulary } from "@/modules/document-model/vocabulary";
import { cleanRecordLayout, parseRecordLayout } from "@/modules/database-model/record-layout";
import { withOptionColors } from "@/modules/database-model/option-colors";

const templateText = z.string();
// The icon a template may bring (imported templates, #116): an emoji or a
// symbol, never an image of another page.
const templateIconSchema = pageIconSchema.refine((value) => !!value && !value.startsWith("/"));
// The content of a saved document template (applying, exchange, journals).
export const savedDocumentTemplateSchema = z.object({ html: z.string().max(2_000_000) });
type TemplateCommand = {
  action?: unknown;
  workspaceId?: unknown;
  templateId?: unknown;
  version?: unknown;
  name?: unknown;
  visibility?: unknown;
  category?: unknown;
  spaceId?: unknown;
  spaceMeta?: unknown;
  meta?: unknown;
  private?: unknown;
};
type TemplateMetadata = {
  meta?: PortableMeta;
  database?: { fields: Field[] };
  rows?: Pick<Row, "cells">[];
  rowTemplates?: Pick<Row, "cells">[];
};
export type PageTemplate = {
  id: string;
  workspace_id: string;
  name: string;
  kind: "document" | "database" | "notebook";
  payload: string;
  visibility: TemplateVisibility;
  category?: TemplateCategory;
  created_by: string;
  version: number;
  deleted_at: string | null;
  // The space the template belongs to (#136); null: the whole workspace.
  space_id?: string | null;
};
// A space a template may belong to: a live one of the workspace the person
// may write in.
export async function requireTemplateSpace(user: Identity, workspaceId: string, spaceId: string): Promise<Space> {
  // Raw: read as a Space.
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=?", spaceId, workspaceId);
  if (!space || space.deleted_at) throw new HttpError(404, "Bereich nicht gefunden.");
  if (!["editor", "owner"].includes(await spaceRole(user, space) || "")) throw new HttpError(403, "Keine Schreibrechte in diesem Bereich.");
  return space;
}
// Templates of the whole workspace shared with it: only its owners (#136);
// private ones and those of a space whoever may write there.
export async function requireTemplateScope(user: Identity, workspaceId: string, spaceId: string | null, visibility: string) {
  if (spaceId) await requireTemplateSpace(user, workspaceId, spaceId);
  else if (visibility === "workspace" && !(await canManageTaxonomy(user, workspaceId)))
    throw new HttpError(403, "Vorlagen für den ganzen Arbeitsbereich speichern nur Eigentümer. Speichere sie für diesen Bereich.");
}
// The tags and definitions of a space a template refers to (#136): its
// page's marked ones and the tags its records name that belong to the
// space `spaceId` it was made in.
export async function templateSpaceRefs(payload: string, workspaceId: string, spaceId: string | null): Promise<{ kind: MetaKind; name: string }[]> {
  if (!spaceId) return [];
  const data: TemplateMetadata = JSON.parse(payload);
  const refs = new Map<string, { kind: MetaKind; name: string }>();
  for (const t of data.meta?.tags ?? []) if (t.space) refs.set(metaKey("tag", t.name), { kind: "tag", name: t.name });
  for (const p of data.meta?.properties ?? []) if (p.space) refs.set(metaKey("property", p.name), { kind: "property", name: p.name });
  const own = new Set((await contextTags(workspaceId, spaceId)).filter((t) => t.spaceId).map((t) => foldName(t.name)));
  const fields = (data.database?.fields ?? []).filter(isTagField);
  for (const row of [...(data.rows ?? []), ...(data.rowTemplates ?? [])])
    for (const f of fields) {
      const value = row.cells?.[f.id];
      if (!Array.isArray(value)) continue;
      for (const entry of value) {
        const name = templateText.safeParse(entry).data;
        if (name !== undefined && own.has(foldName(name))) refs.set(metaKey("tag", name), { kind: "tag", name });
      }
    }
  return [...refs.values()];
}
// The refs taken out of a template (for the whole workspace).
export async function stripSpaceRefs(payload: string, refs: { kind: MetaKind; name: string }[]) {
  const items: ForeignMeta[] = refs.map((r) => ({ kind: r.kind, id: metaKey(r.kind, r.name), name: r.name, spaceId: null, pages: 0, records: 0, sameName: null, candidates: [] }));
  return (await resolveTemplatePayload(payload, items, { default: "remove" })).payload;
}
export async function requireTemplate(
  user: Identity,
  templateId: TemplateCommand["templateId"],
  workspaceId: string,
  includeDeleted = false,
): Promise<PageTemplate> {
  // The old row type: a template always has its workspace, name, kind, payload and creator.
  const [template] = await orm
    .select({
      ...getTableColumns(templatesTable),
      workspace_id: dsql<PageTemplate["workspace_id"]>`${templatesTable.workspace_id}`,
      name: dsql<PageTemplate["name"]>`${templatesTable.name}`,
      kind: dsql<PageTemplate["kind"]>`${templatesTable.kind}`,
      payload: dsql<PageTemplate["payload"]>`${templatesTable.payload}`,
      created_by: dsql<PageTemplate["created_by"]>`${templatesTable.created_by}`,
      visibility: dsql<TemplateVisibility>`${templatesTable.visibility}`,
      category: dsql<TemplateCategory>`${templatesTable.category}`,
    })
    .from(templatesTable)
    .where(eq(templatesTable.id, z.string().uuid().parse(templateId)))
    .limit(1);
  if (!template || (template.deleted_at && !includeDeleted))
    throw new HttpError(404, "Vorlage fehlt.");
  if (
    forAllWorkspaces(template.visibility) &&
    !template.deleted_at &&
    template.workspace_id !== workspaceId
  ) {
    await requireMember(user, workspaceId);
    return template;
  }
  await requireMember(user, template.workspace_id);
  if (template.visibility === "private" && template.created_by !== user.id)
    throw new HttpError(403, "Private Vorlage.");
  // Templates of the workspace carry its content; guests see only what is
  // shared with them.
  if (template.visibility === "workspace" && template.created_by !== user.id && await isGuest(user, template.workspace_id))
    throw new HttpError(403, "Private Vorlage.");
  // A space's templates: for whoever may open that space (#136).
  if (template.created_by !== user.id && !(await canSeeScopedTemplate(user, template))) throw new HttpError(403, "Vorlage eines anderen Bereichs.");
  if (template.workspace_id !== workspaceId)
    throw new HttpError(400, "Vorlage muss im Arbeitsbereich liegen.");
  return template;
}

// The enclosing command transaction makes validation, backup and replacement atomic.
// `plan`: what to do with the tags and definitions of the template's space
// when it is used in another one (#136, modules/documents/meta-scope-server.ts); without
// one the same-named ones there, else copies.
export async function applyPageTemplate(
  user: Identity,
  page: Page,
  template: PageTemplate,
  backup = true,
  plan?: MetaPlan,
) {
  if (template.kind !== page.kind)
    throw new HttpError(400, "Vorlagentyp passt nicht zur Seite.");
  const quota = await quotaCheckpoint(page.workspace_id);
  const instantiated = await instantiateTemplateFiles(
    user,
    page.id,
    template.id,
    template.payload,
  );
  await quota();
  const scope = { workspaceId: page.workspace_id, spaceId: page.space_id };
  const resolved = await resolveTemplatePayload(instantiated, await templateDependencies(template, scope), plan, scope);
  const payload = templateFlowlets(resolved.payload, page.id);
  let snapshotId: string | undefined;
  if (page.kind === "document") {
    const source = savedDocumentTemplateSchema.parse(JSON.parse(payload));
    const stored = storedDocument(source.html);
    if (backup) {
      snapshotId = id();
      // Raw: INSERT … SELECT with bound values (the builder's insert().select() needs every column of snapshots).
      await run(
        "INSERT INTO snapshots(id,page_id,state,html,title,created_by) SELECT ?,page_id,state,html,?,? FROM documents WHERE page_id=?",
        snapshotId,
        page.title,
        user.id,
        page.id,
      );
    }
    await orm.update(documentsTable).set({ ...stored, generation: id() }).where(eq(documentsTable.page_id, page.id));
  } else if (page.kind === "notebook") {
    // Paper and handwriting of the sheets; imported PDF pages become plain
    // paper of their size (the PDFs are not part of templates).
    const source = z.object({ notebook: notebookArchiveSchema }).parse(JSON.parse(payload));
    await importNotebook(page.id, source.notebook, new Map(), user.id);
  } else {
    const source = savedDatabaseTemplateSchema.parse(JSON.parse(payload));
    const fields: Field[] = source.database.fields;
    validateRelationGraph(
      source.relationPairs,
      new Map(
        source.database.page_id
          ? [[source.database.page_id, { fields, rows: source.rows }]]
          : [],
      ),
    );
    if (
      new Set(fields.map((f) => f.id)).size !== fields.length ||
      new Set(source.database.views.map((v) => v.id)).size !==
        source.database.views.length ||
      new Set(source.rows.map((r) => r.id)).size !== source.rows.length
    )
      throw new HttpError(
        400,
        "Doppelte Eigenschaft, Ansicht oder Datensatz-ID in Vorlage.",
      );
    const rowMap = new Map(source.rows.map((r) => [r.id, id()]));
    const nextFields = await mapAsync(fields, async (f): Promise<Field> => {
      if (!f.relationPage) return f;
      if (f.relationPage === source.database.page_id)
        return copiedPickerFilter({ ...f, relationPage: page.id }, rowMap);
      try {
        const related = await requirePage(user, f.relationPage);
        if (
          related.workspace_id === page.workspace_id &&
          related.kind === "database"
        )
          return f;
      } catch (error) {
        // Inaccessible external relations are not copied.
        if (!(error instanceof HttpError)) throw error;
      }
      return copiedPickerFilter({ ...f, relationPage: undefined });
    });
    const rewriteHtml = (html: string) =>
      cleanHtml(html, (tagName, attribs) => {
        const attrs = { ...attribs };
        if (
          source.database.page_id &&
          attrs.href === `/#page=${source.database.page_id}`
        )
          attrs.href = `/#page=${page.id}`;
        return { tagName, attribs: attrs };
      });
    const rewriteCells = async (values: Row["cells"]) =>
      Object.fromEntries(
        await mapAsync(fields
          .filter(
            (f) =>
              !TEMPLATE_UNCARRIED_TYPES.has(f.type) && Object.hasOwn(values, f.id),
          ), async (f) => {
            let value = values[f.id];
            if (f.type === "relation") {
              const target = nextFields.find(
                (n) => n.id === f.id,
              )?.relationPage;
              value = await flatMapAsync((Array.isArray(value) ? value : []), async (entry) => {
                const rid = templateText.safeParse(entry).data;
                if (rid === undefined || !target) return [];
                if (f.relationPage === source.database.page_id)
                  return rowMap.has(rid) ? [rowMap.get(rid)!] : [];
                return (await orm.select({ id: rowsTable.id }).from(rowsTable).where(and(eq(rowsTable.id, rid), eq(rowsTable.page_id, target))).limit(1)).length
                  ? [rid]
                  : [];
              });
            } else if (f.type === "person") {
              // One id or, with "Mehrere Personen", a list (#535): keep the
              // people who are members of this workspace (#886).
              const kept = await filterAsync(personIds(value), async (uid) =>
                (await orm
                  .select({ user_id: membersTable.user_id })
                  .from(membersTable)
                  .where(and(eq(membersTable.workspace_id, page.workspace_id), eq(membersTable.user_id, uid)))
                  .limit(1)).length > 0,
              );
              value = personCell(f, kept);
            }
            return [f.id, value];
          }),
      );
    const rows = await mapAsync(source.rows, async (r) => ({
      ...r,
      cells: await rewriteCells(r.cells),
      html: rewriteHtml(r.content),
    }));
    const templates = await mapAsync((source.rowTemplates || []), async (t) => ({
      ...t,
      cells: await rewriteCells(t.cells),
      html: rewriteHtml(t.html),
    }));
    if (
      rows.some((r) => JSON.stringify(r.cells).length > 200000) ||
      templates.some((t) => JSON.stringify(t.cells).length > 200000)
    )
      throw new HttpError(413, "Datensatz in Vorlage zu groß.");
    if ((await hiddenRowIds(user, page)).size)
      throw new HttpError(
        403,
        "Die Datenbank enthält private Einträge, die du nicht siehst. Nur Besitzer ersetzen sie durch eine Vorlage.",
      );
    if (backup) snapshotId = await databaseSnapshot(user, page);
    await orm.delete(commentsTable).where(and(eq(commentsTable.page_id, page.id), isNotNull(commentsTable.row_id)));
    await orm.delete(rowsTable).where(eq(rowsTable.page_id, page.id));
    await flushRelationChanges(user);
    await orm.delete(twoWayRelationsTable).where(or(eq(twoWayRelationsTable.left_page, page.id), eq(twoWayRelationsTable.right_page, page.id)));
    await orm.delete(rowTemplatesTable).where(eq(rowTemplatesTable.page_id, page.id));
    await orm
      .update(databasesTable)
      .set({
        // Templates saved before #868: their options get their colours.
        fields: JSON.stringify(withOptionColors(nextFields)),
        views: JSON.stringify(remapViewReferences(source.database.views, fields, rowMap)),
        version: dsql`${databasesTable.version} + 1`,
      })
      .where(eq(databasesTable.page_id, page.id));
    // The template's record layout, for its properties; a template
    // without one keeps the database's.
    if (source.database.recordLayout !== undefined)
      await orm
        .update(databasesTable)
        .set({ record_layout: JSON.stringify(cleanRecordLayout(parseRecordLayout(source.database.recordLayout), nextFields)) })
        .where(eq(databasesTable.page_id, page.id));
    // The card mapping of a flashcard deck, before the records (their
    // cards are indexed with it).
    const study = fittingStudySettings(source.database.settings?.study, nextFields);
    const vocabulary = fittingVocabulary(source.database.settings?.vocabulary, nextFields);
    if (study || vocabulary) await storeSettings(page.id, { ...(await databaseSettings(page.id)), ...(study && { study }), ...(vocabulary && { vocabulary }) });
    // A prefix another database already uses: a free one (WEB2).
    await claimTicketPrefix(page.id);
    for (const row of rows) {
      const rid = rowMap.get(row.id)!;
      await orm
        .insert(rowsTable)
        .values({ id: rid, page_id: page.id, cells: JSON.stringify(row.cells), position: row.position, created_by: user.id, updated_by: user.id });
      await replaceRowDocument(rid, row.html, user.id);
    }
    // Tasks in the template's records count in "My tasks" right away.
    await reindexRowTasks(user, page, rows.map((row) => rowMap.get(row.id)!));
    // Tag-backed properties use this workspace's tags (#79).
    await reconcileTagFields(user, page.id);
    for (const pair of source.relationPairs) {
      const copied = {
        ...pair,
        id: id(),
        left_page: page.id,
        right_page: page.id,
      };
      await insertRelationPair(copied);
      await initializeRelationPair(copied);
    }
    let defaultUsed: boolean = false;
    for (const t of templates) {
      const isDefault: boolean = t.is_default === 1 && !defaultUsed;
      defaultUsed ||= isDefault;
      await orm.insert(rowTemplatesTable).values({
        id: id(),
        page_id: page.id,
        name: t.name,
        cells: JSON.stringify(t.cells),
        html: t.html,
        is_default: isDefault ? 1 : 0,
        created_by: user.id,
      });
    }
    // A copied form always starts with a new inactive, members-only link.
    await orm
      .insert(formsTable)
      .values({ page_id: page.id, token: id(), enabled: 0, internal: 1, anonymous: 0, config: JSON.stringify(source.formConfig || formConfigSchema.parse({})) })
      .onConflictDoUpdate({
        target: formsTable.page_id,
        set: { token: dsql`excluded.token`, enabled: 0, internal: 1, anonymous: 0, config: dsql`excluded.config` },
      });
  }
  await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, page.id));
  const appearance = z
    .object({ appearance: appearanceSchema.optional() })
    .parse(JSON.parse(payload)).appearance;
  if (appearance) await applyAppearance(page.id, appearance);
  // An emoji the template brings (imported templates, #116).
  const icon = z.object({ icon: templateIconSchema }).safeParse(JSON.parse(payload));
  if (icon.success) await orm.update(pagesTable).set({ icon: icon.data.icon }).where(eq(pagesTable.id, page.id));
  // Tags and property values of the template's page (modules/documents/page-properties-server.ts).
  const meta = z.object({ meta: portableMetaSchema }).safeParse(JSON.parse(payload));
  if (meta.success) await applyPortableMeta(user, page, meta.data.meta, { createProperties: resolved.createProperties });
  return { ok: true, snapshotId };
}

export async function databaseTemplateExtras(user: Identity, page: Page) {
  const pageId = page.id;
  return {
    relationPairs: (await relationPairs(pageId)).filter(
      (p) => p.left_page === pageId && p.right_page === pageId,
    ),
    rowTemplates: await mapAsync(
      // The old row type: is_default is 0 or 1 (DEFAULT 0).
      await orm
        .select({
          name: rowTemplatesTable.name,
          cells: rowTemplatesTable.cells,
          html: rowTemplatesTable.html,
          is_default: dsql`${rowTemplatesTable.is_default}`.mapWith(rowTemplatesTable.is_default),
        })
        .from(rowTemplatesTable)
        .where(eq(rowTemplatesTable.page_id, pageId)),
      // Without the values of properties hidden from the person saving.
      async (t) => ({ ...t, cells: await readableTemplateCells(user, page, t.cells) }),
    ),
    formConfig: formConfigSchema.parse(
      JSON.parse(
        String(
          (await orm.select({ config: formsTable.config }).from(formsTable).where(eq(formsTable.page_id, pageId)).limit(1))[0]?.config ||
            "{}",
        ),
      ),
    ),
  };
}

const ALL_WORKSPACES_SQL = FOR_ALL_WORKSPACES.map((v) => `'${v}'`).join(",");
export async function listPageTemplates(user: Identity, workspaceId: string) {
  const role = await requireMember(user, workspaceId);
  const guest = await isGuest(user, workspaceId);
  // Raw: SELECT * FROM spaces (read as a Space); the templates' query uses the dialect helper sql.jsonText.
  const spaces = new Map((await all<Space>("SELECT * FROM spaces WHERE workspace_id=?", workspaceId)).map((sp) => [sp.id, sp]));
  return (await filterAsync(await all<PageTemplate & { icon?: unknown }>(
    `SELECT id,workspace_id,space_id,name,kind,visibility,category,created_by,version,deleted_at,${sql.jsonText("payload", "$.icon")} icon FROM templates
     WHERE (workspace_id=? AND (visibility IN (${guest ? ALL_WORKSPACES_SQL : `'workspace',${ALL_WORKSPACES_SQL}`}) OR created_by=?))
        OR (workspace_id<>? AND visibility IN (${ALL_WORKSPACES_SQL}) AND deleted_at IS NULL)
     ORDER BY name`,
    workspaceId,
    user.id,
    workspaceId,
  ), async (t) => t.workspace_id !== workspaceId || t.created_by === user.id || await canSeeScopedTemplate(user, t)))
    .map(({ workspace_id, icon, ...t }) => {
      const parsedIcon = templateIconSchema.safeParse(icon);
      return {
        ...t,
        space_id: workspace_id === workspaceId ? (t.space_id ?? null) : null,
        ...(!!t.space_id && workspace_id === workspaceId && { space_name: spaces.get(t.space_id)?.name ?? "" }),
        ...(parsedIcon.success && { icon: parsedIcon.data }),
        // Instance templates from other workspaces are only used, not managed.
        shared: workspace_id !== workspaceId,
        can_manage: mayManageTemplate(user, role, { ...t, workspace_id }, workspaceId),
      };
    });
}
// A template as the gallery lists it (modules/templates/ui/saved-templates.tsx).
export type ListedTemplate = Awaited<ReturnType<typeof listPageTemplates>>[number];
// template.update, template.delete, template.restore: by whoever may manage
// the template (modules/shared/template-rules.ts, templateManageRefusal).
export async function managePageTemplate(
  user: Identity,
  input: TemplateCommand,
) {
  const workspaceId = z.string().uuid().parse(input.workspaceId);
  const template = await requireTemplate(user, input.templateId, workspaceId, true);
  const role = await requireMember(user, workspaceId, "editor");
  const refusal = templateManageRefusal(user, role, template, workspaceId);
  if (refusal === "manager") throw new HttpError(403, TEMPLATE_REFUSALS.manager);
  if (input.version !== template.version)
    throw new HttpError(
      409,
      "Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.",
    );
  if (refusal === "admin") throw new HttpError(403, TEMPLATE_REFUSALS.admin);
  if (input.action === "template.delete")
    await orm.update(templatesTable).set({ deleted_at: nowText(), version: dsql`${templatesTable.version} + 1` }).where(eq(templatesTable.id, template.id));
  else if (input.action === "template.restore")
    await orm.update(templatesTable).set({ deleted_at: null, version: dsql`${templatesTable.version} + 1` }).where(eq(templatesTable.id, template.id));
  else {
    if (template.deleted_at)
      throw new HttpError(409, "Vorlage zuerst wiederherstellen.");
    const visibility = z.enum(TEMPLATE_VISIBILITIES).parse(input.visibility);
    if (forAllWorkspaces(visibility) && !user.isAdmin) throw new HttpError(403, TEMPLATE_REFUSALS.admin);
    // The scope (#136): `spaceId` null for the whole workspace, a space's
    // id, or left out to keep it. Instance and public templates belong to
    // the whole workspace.
    const before = template.space_id ?? null;
    let spaceId = input.spaceId === undefined ? before : input.spaceId === null ? null : z.string().uuid().parse(input.spaceId);
    if (forAllWorkspaces(visibility)) spaceId = null;
    let payload = template.payload;
    if (spaceId !== before || (visibility === "workspace" && template.visibility !== "workspace")) {
      await requireTemplateScope(user, workspaceId, spaceId, visibility);
      payload = await rescopedPayload(user, template, workspaceId, spaceId, input);
    }
    await orm
      .update(templatesTable)
      .set({
        name: z.string().trim().min(1).max(500).parse(input.name),
        visibility,
        category: z
          .enum(templateCategoryIds)
          .or(z.literal(""))
          .catch("")
          .parse(input.category ?? template.category ?? ""),
        space_id: spaceId,
        payload,
        version: dsql`${templatesTable.version} + 1`,
      })
      .where(eq(templatesTable.id, template.id));
  }
  return { ok: true };
}

// A template's payload for another scope (#136): for the whole workspace
// without its space's tags and definitions (refused unless `spaceMeta:
// "remove"`); for another space with them mapped, copied there (created
// now) or removed per `meta`.
async function rescopedPayload(user: Identity, template: PageTemplate, workspaceId: string, spaceId: string | null, input: TemplateCommand) {
  const before = template.space_id ?? null;
  if (!spaceId) {
    const refs = await templateSpaceRefs(template.payload, workspaceId, before);
    if (!refs.length) return template.payload;
    if (input.spaceMeta !== "remove") throw new HttpError(409, spaceRefsMessage(refs));
    return await stripSpaceRefs(template.payload, refs);
  }
  if (!before || before === spaceId) return template.payload;
  return await materializedPayload(user, template, { workspaceId, spaceId }, metaPlanInput.parse(input.meta));
}
// The payload for a template of `target`: what it brings from its space,
// resolved – copies are created in the target space right away, so the
// template finds them there.
async function materializedPayload(user: Identity, template: PageTemplate, target: MoveTarget, plan: MetaPlan | undefined) {
  const items = await templateDependencies(template, target);
  if (!items.length) return template.payload;
  const resolved = await resolveTemplatePayload(template.payload, items, plan, target);
  await createTemplateCopies(user.id, resolved.copies, target);
  return resolved.payload;
}

// "template.copy": { workspaceId, templateId, spaceId (null: the whole
// workspace), name?, private?, meta?, spaceMeta? } – a copy of a template
// for another scope, its space's tags and definitions resolved (#136).
export async function copyPageTemplate(user: Identity, input: TemplateCommand) {
  const workspaceId = z.string().uuid().parse(input.workspaceId);
  await requireMember(user, workspaceId, "editor");
  const template = await requireTemplate(user, input.templateId, workspaceId);
  const spaceId = input.spaceId === null || input.spaceId === undefined ? null : z.string().uuid().parse(input.spaceId);
  const visibility = input.private ? "private" : "workspace";
  await requireTemplateScope(user, workspaceId, spaceId, visibility);
  const payload = await rescopedPayload(user, { ...template, space_id: template.workspace_id === workspaceId ? (template.space_id ?? null) : null }, workspaceId, spaceId, input);
  // The files kept with it count again (the person's storage: with the
  // command, modules/api/api.ts).
  const quota = await quotaCheckpoint(workspaceId);
  const copyId = id();
  await orm.insert(templatesTable).values({
    id: copyId,
    workspace_id: workspaceId,
    space_id: spaceId,
    name: z.string().trim().min(1).max(500).parse(input.name ?? template.name),
    kind: template.kind,
    payload,
    created_by: user.id,
    visibility,
    category: template.category ?? "",
  });
  for (const file of await orm
    .select({ original_id: templateFilesTable.original_id, name: templateFilesTable.name, mime: templateFilesTable.mime, data: templateFilesTable.data })
    .from(templateFilesTable)
    .where(eq(templateFilesTable.template_id, template.id)))
    await orm
      .insert(templateFilesTable)
      .values({ id: id(), template_id: copyId, original_id: file.original_id, name: file.name, mime: file.mime, data: file.data });
  await quota();
  return { ok: true, id: copyId };
}

// "template.dependencies": { workspaceId, templateId, spaceId } – what using
// (or copying) the template in that space brings from its own space.
export async function pageTemplateDependencies(user: Identity, input: TemplateCommand) {
  const workspaceId = z.string().uuid().parse(input.workspaceId);
  const template = await requireTemplate(user, input.templateId, workspaceId);
  const spaceId = z.string().uuid().parse(input.spaceId);
  // Only a space the person may use the template in – nothing about the
  // tags of a space they cannot open.
  await requireTemplateSpace(user, workspaceId, spaceId);
  return { items: template.workspace_id === workspaceId ? (await templateDependencies(template, { workspaceId, spaceId })) : [] };
}

// "template.properties": { workspaceId, templateId, spaceId, meta? } – the
// page properties a page made from the template in that space gets, in the
// template's order, with their values: as applyPageTemplate puts them
// (applyPortableMeta in modules/documents/page-properties-server.ts), only without
// creating anything. The computed ones (created/edited at/by) are left
// out. Pages of end-to-end encrypted spaces carry no properties: none.
export async function pageTemplateProperties(user: Identity, input: TemplateCommand): Promise<{ properties: TemplatePropertyField[] }> {
  const workspaceId = z.string().uuid().parse(input.workspaceId);
  const template = await requireTemplate(user, input.templateId, workspaceId);
  const spaceId = z.string().uuid().parse(input.spaceId);
  await requireTemplateSpace(user, workspaceId, spaceId);
  if (await isEncryptedPage({ space_id: spaceId })) return { properties: [] };
  const scope = { workspaceId, spaceId };
  const resolved = await resolveTemplatePayload(template.payload, await templateDependencies(template, scope), metaPlanInput.parse(input.meta), scope);
  const meta = z.object({ meta: portableMetaSchema }).safeParse(JSON.parse(resolved.payload));
  if (!meta.success) return { properties: [] };
  const defs = await contextProperties(workspaceId, spaceId);
  const fields = new Map<string, TemplatePropertyField>();
  for (const property of meta.data.meta?.properties ?? []) {
    if (isComputedProperty(property.type)) continue;
    const name = cleanName(property.name, MAX_PROPERTY_NAME);
    if (!name) continue;
    const stored = defs.find((d) => foldName(d.name) === foldName(name));
    const copy = resolved.createProperties.has(foldName(name));
    // Neither there nor created for the page: applying leaves it out.
    if (!stored && !copy) continue;
    if (stored && isComputedProperty(stored.type)) continue;
    let def: PagePropertyDef = stored ?? { id: "", name, type: property.type, options: [], position: 0 };
    // A copy gets the options its value needs.
    if (copy && ["select", "multiselect"].includes(def.type)) {
      const wanted = [...(property.options || []), ...(Array.isArray(property.value) ? property.value : [property.value])].flatMap((entry) => {
        const option = templateText.safeParse(entry).data;
        return option?.trim() ? [option] : [];
      });
      def = { ...def, options: cleanOptions([...def.options, ...wanted].slice(0, MAX_OPTIONS)) };
    }
    let value: Awaited<ReturnType<typeof parsePropertyValue>> = null;
    try {
      value = await parsePropertyValue(def, convertValue({ ...def, type: property.type }, def, property.value), workspaceId);
    } catch {
      // A value that does not fit is left out, as when applying.
    }
    const key = stored?.id ?? name;
    fields.set(key, { key, id: stored?.id ?? null, name: def.name, type: def.type, options: def.options, value });
  }
  return { properties: [...fields.values()] };
}
