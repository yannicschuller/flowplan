// PDF templates (#1206, part 2 of #1203): Typst templates of a workspace or
// of one database (several per database, one of them its default), stored
// in pdf_templates (modules/platform/db.ts schema 206). Rendering, the data they get and
// the preview are in modules/import-export/pdf-template-render.ts; design in
// docs/specs/pdf-export.md.
//
// Who: a workspace's templates are changed by its owners (like the
// workspace's print presets), a database's by the editors of the database.
// Using a template – choosing it for a PDF – needs only read access: the
// members of the workspace for its templates, whoever reads the database
// for the database's; what goes into the PDF is always what the exporting
// person may read.
import { z } from "zod";
import { all, audit, id, one, run } from "@/modules/platform/db";
import { refuseReadToken } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { memberRole, pageRole, requirePage } from "@/modules/workspaces/permissions";
import { ct } from "@/modules/platform/content-locale";
import type { Identity, Page } from "@/modules/shared/types";

export const PDF_TEMPLATE_LIMITS = { name: 80, source: 200_000, perWorkspace: 50 };
// "" none, "workspace" the workspace's logo, or a file of Flowplan.
export const logoSchema = z.union([z.literal(""), z.literal("workspace"), z.string().regex(/^\/api\/files\/[0-9a-f-]{36}$/i)]);
export type PdfTemplate = {
  id: string;
  workspaceId: string;
  databaseId: string | null;
  name: string;
  source: string;
  logo: string;
  isDefault: boolean;
  version: number;
  updatedAt: number;
  // Whether the caller may change it.
  canEdit: boolean;
};
type Row = {
  id: string;
  workspace_id: string;
  database_id: string | null;
  name: string;
  source: string;
  logo: string;
  is_default: number;
  version: number;
  updated_at: number;
};

// The start of a new template: the standard look, a header with the logo,
// a footer with page numbers, and every record (or the page) as a section –
// written to be changed.
export function starterSource() {
  return [
    `// ${ct("PDF-Vorlage in Typst – Hilfe: Drucken und PDF → PDF-Vorlagen", "PDF template in Typst – help: Printing and PDF → PDF templates")}`,
    `#import "/flowplan.typ": *`,
    `#show: flowplan-style`,
    ``,
    `#set page(`,
    `  header: [#logo(height: 1cm) #h(1fr) #text(size: 9pt, data.workspace.name)],`,
    `  footer: context align(center, text(size: 9pt, counter(page).display("1 / 1", both: true))),`,
    `)`,
    ``,
    `#if data.page != none [`,
    `  = #data.page.title`,
    `  #content(data.page)`,
    `]`,
    ``,
    `#for (i, record) in data.records.enumerate() [`,
    `  #if i > 0 { pagebreak() }`,
    `  = #record.title`,
    `  #properties(record)`,
    `  #content(record)`,
    `]`,
  ].join("\n");
}

const toTemplate = (row: Row, canEdit: boolean): PdfTemplate => ({
  id: row.id,
  workspaceId: row.workspace_id,
  databaseId: row.database_id,
  name: row.name,
  source: row.source,
  logo: row.logo,
  isDefault: !!row.is_default,
  version: row.version,
  updatedAt: row.updated_at,
  canEdit,
});

// May the person change templates of this scope?
async function mayEdit(user: Identity, workspaceId: string, database: Page | null) {
  if (user.apiScope === "read") return false;
  if (database) {
    const role = await pageRole(user, database);
    return role === "owner" || role === "editor";
  }
  return (await memberRole(user, workspaceId)) === "owner";
}
async function databaseOf(user: Identity, databaseId: string) {
  const page = await requirePage(user, databaseId);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  return page;
}

// The templates a person can choose: the workspace's, and with
// `databaseId` also that database's. Without the source (`full`: with it).
export async function listPdfTemplates(user: Identity, input: { workspaceId?: unknown; databaseId?: unknown; full?: boolean }) {
  let workspaceId: string, database: Page | null = null;
  if (input.databaseId) {
    database = await databaseOf(user, z.uuid().parse(input.databaseId));
    workspaceId = database.workspace_id;
  } else {
    workspaceId = z.uuid().parse(input.workspaceId);
    if (!(await memberRole(user, workspaceId))) throw new HttpError(403, "Keine Berechtigung für diesen Arbeitsbereich.");
  }
  const rows = await all<Row>(
    `SELECT * FROM pdf_templates WHERE workspace_id=? AND (database_id IS NULL${database ? " OR database_id=?" : ""}) ORDER BY database_id IS NULL, is_default DESC, name`,
    ...(database ? [workspaceId, database.id] : [workspaceId]),
  );
  const workspaceEdit = await mayEdit(user, workspaceId, null);
  const databaseEdit = database ? await mayEdit(user, workspaceId, database) : false;
  return rows.map((row) => {
    const template = toTemplate(row, row.database_id ? databaseEdit : workspaceEdit);
    return input.full ? template : { ...template, source: "" };
  });
}

// One template the person may use (`rootId`: the database or page the PDF
// is made of – a database's template fits only its own database).
export async function usablePdfTemplate(user: Identity, templateId: string, rootId?: string | null): Promise<PdfTemplate> {
  const row = await one<Row>("SELECT * FROM pdf_templates WHERE id=?", z.uuid().parse(templateId));
  if (!row) throw new HttpError(404, "PDF-Vorlage nicht gefunden.");
  let database: Page | null = null;
  if (row.database_id) {
    database = await databaseOf(user, row.database_id).catch(() => {
      throw new HttpError(404, "PDF-Vorlage nicht gefunden.");
    });
    if (rootId !== undefined && rootId !== row.database_id) throw new HttpError(400, "Diese PDF-Vorlage gehört zu einer anderen Datenbank.");
  } else if (!(await memberRole(user, row.workspace_id))) {
    // Guests use the templates of the databases they read, through those.
    if (!rootId) throw new HttpError(404, "PDF-Vorlage nicht gefunden.");
    const root = await requirePage(user, rootId).catch(() => null);
    if (!root || root.workspace_id !== row.workspace_id) throw new HttpError(404, "PDF-Vorlage nicht gefunden.");
  }
  return toTemplate(row, await mayEdit(user, row.workspace_id, database));
}

const saveSchema = z
  .object({
    id: z.uuid().optional(),
    workspaceId: z.uuid().optional(),
    databaseId: z.uuid().nullable().optional(),
    name: z.string().trim().min(1).max(PDF_TEMPLATE_LIMITS.name),
    source: z.string().max(PDF_TEMPLATE_LIMITS.source),
    logo: logoSchema.default(""),
    isDefault: z.boolean().default(false),
    // The version the person edited: a newer one is not overwritten.
    version: z.number().int().positive().optional(),
  })
  .strict();

// Creates (without `id`) or changes a template.
export async function savePdfTemplate(user: Identity, input: unknown): Promise<PdfTemplate> {
  refuseReadToken(user);
  const o = saveSchema.parse(input);
  const now = Date.now();
  if (o.id) {
    const row = await one<Row>("SELECT * FROM pdf_templates WHERE id=?", o.id);
    if (!row) throw new HttpError(404, "PDF-Vorlage nicht gefunden.");
    const database = row.database_id ? await databaseOf(user, row.database_id) : null;
    if (!(await mayEdit(user, row.workspace_id, database))) throw new HttpError(403, "Keine Berechtigung, diese PDF-Vorlage zu ändern.");
    if (o.version !== undefined && o.version !== row.version) throw new HttpError(409, "Die PDF-Vorlage wurde inzwischen geändert. Bitte neu laden.");
    if (o.isDefault && row.database_id) await run("UPDATE pdf_templates SET is_default=0 WHERE database_id=? AND id<>?", row.database_id, row.id);
    await run(
      "UPDATE pdf_templates SET name=?,source=?,logo=?,is_default=?,version=version+1,updated_by=?,updated_at=? WHERE id=?",
      o.name,
      o.source,
      o.logo,
      o.isDefault && row.database_id ? 1 : 0,
      user.id,
      now,
      row.id,
    );
    await audit(user.id, "pdfTemplate.update", row.id, o.name);
    return toTemplate((await one<Row>("SELECT * FROM pdf_templates WHERE id=?", row.id))!, true);
  }
  const database = o.databaseId ? await databaseOf(user, o.databaseId) : null;
  const workspaceId = database ? database.workspace_id : z.uuid().parse(o.workspaceId);
  if (o.workspaceId && o.workspaceId !== workspaceId) throw new HttpError(400, "Die Datenbank gehört zu einem anderen Arbeitsbereich.");
  if (!(await mayEdit(user, workspaceId, database))) throw new HttpError(403, "Keine Berechtigung, hier PDF-Vorlagen anzulegen.");
  const count = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM pdf_templates WHERE workspace_id=?", workspaceId))?.n ?? 0;
  if (Number(count) >= PDF_TEMPLATE_LIMITS.perWorkspace) throw new HttpError(400, `Höchstens ${PDF_TEMPLATE_LIMITS.perWorkspace} PDF-Vorlagen je Arbeitsbereich.`);
  const tid = id();
  if (o.isDefault && database) await run("UPDATE pdf_templates SET is_default=0 WHERE database_id=?", database.id);
  await run(
    "INSERT INTO pdf_templates(id,workspace_id,database_id,name,source,logo,is_default,version,created_by,updated_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,?,?,?,?)",
    tid,
    workspaceId,
    database?.id ?? null,
    o.name,
    o.source,
    o.logo,
    o.isDefault && database ? 1 : 0,
    user.id,
    user.id,
    now,
    now,
  );
  await audit(user.id, "pdfTemplate.create", tid, o.name);
  return toTemplate((await one<Row>("SELECT * FROM pdf_templates WHERE id=?", tid))!, true);
}

export async function deletePdfTemplate(user: Identity, input: { id?: unknown }) {
  refuseReadToken(user);
  const row = await one<Row>("SELECT * FROM pdf_templates WHERE id=?", z.uuid().parse(input.id));
  if (!row) throw new HttpError(404, "PDF-Vorlage nicht gefunden.");
  const database = row.database_id ? await databaseOf(user, row.database_id) : null;
  if (!(await mayEdit(user, row.workspace_id, database))) throw new HttpError(403, "Keine Berechtigung, diese PDF-Vorlage zu ändern.");
  await run("DELETE FROM pdf_templates WHERE id=?", row.id);
  await audit(user.id, "pdfTemplate.delete", row.id, row.name);
  return { ok: true as const };
}

// The scope of a new template or a preview: may the person write templates
// there? (The preview runs drafts, so only for those who may save them.)
export async function requireTemplateEditor(user: Identity, input: { workspaceId?: string | null; databaseId?: string | null }) {
  const database = input.databaseId ? await databaseOf(user, input.databaseId) : null;
  const workspaceId = database ? database.workspace_id : z.uuid().parse(input.workspaceId);
  if (!(await mayEdit(user, workspaceId, database))) throw new HttpError(403, "Keine Berechtigung, hier PDF-Vorlagen anzulegen.");
  return { workspaceId, database };
}
