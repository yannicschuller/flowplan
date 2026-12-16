// The PDF export for the workflow step "PDF erzeugen" (#1207,
// modules/workflows/nodes/pdf.ts), its check (modules/workflows/validate.ts)
// and its choices (modules/workflows/actions.ts): registered into
// modules/workflows/pdf-port.ts, because this module imports workflows and
// workflows may not import it back. Loaded with the journal steps by the
// data steps (modules/api/data-steps.ts) and the job worker.
import { asc, eq, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pageRole } from "@/modules/workspaces/permissions";
import type { Page } from "@/modules/shared/types";
import { registerWorkflowPdfPort } from "@/modules/workflows/pdf-port";
import { pdfTemplatesTable } from "./db-schema/pdf-templates";
import { checkPdfTarget, makePdf, pdfFileName, storePdf } from "./pdf-files";
import { workspacePrintPresets } from "./print-settings";

registerWorkflowPdfPort({
  printPresets: workspacePrintPresets,
  async template(templateId) {
    const t = pdfTemplatesTable;
    const [template] = await orm
      .select({ workspaceId: t.workspace_id, databaseId: t.database_id, updatedBy: t.updated_by, updatedAt: t.updated_at })
      .from(t)
      .where(eq(t.id, templateId))
      .limit(1);
    return template ?? null;
  },
  // The templates of the workspace and of the databases the person reads,
  // and the workspace's print presets.
  async resources(user, workspaceId) {
    const t = pdfTemplatesTable;
    const pdfTemplates = [];
    const templates = await orm
      .select({ id: t.id, name: t.name, databaseId: t.database_id, isDefault: t.is_default })
      .from(t)
      .where(eq(t.workspace_id, workspaceId))
      .orderBy(sql`${t.database_id} IS NULL DESC`, asc(t.name));
    for (const template of templates) {
      // raw: whole pages (SELECT *) go to pageRole.
      const db = template.databaseId ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", template.databaseId) : null;
      if (template.databaseId && !(db && (await pageRole(user, db)))) continue;
      pdfTemplates.push({ ...template, isDefault: !!template.isDefault });
    }
    const print = await workspacePrintPresets(workspaceId);
    return { pdfTemplates, printPresets: print.presets.map((p) => ({ id: p.id, name: p.name, isDefault: p.id === print.defaultId })) };
  },
  async checkTarget(user, target) {
    await checkPdfTarget(user, target);
  },
  fileName: pdfFileName,
  async create(user, request, target, fileName, job) {
    const pdf = await makePdf(user, request, job);
    const stored = await storePdf(user, pdf, target, fileName);
    return { id: stored.id, url: stored.url, name: stored.name, size: stored.size, mime: stored.mime, pages: stored.pages };
  },
});
