// "PDF erzeugen" / "Generate PDF" (#1207, part 3 of #1203): the PDF of
// "Download PDF" – the standard layout with a print preset of the
// workspace, or a PDF template – made without anybody clicking, and stored
// as a file (modules/import-export/pdf-files.ts):
//
//   - Source: a record (the triggering one, or one of an earlier step), a
//     page (with its sub-pages if asked), the records of an earlier step
//     (Find records) or the records a view of a database shows.
//   - Rights: everything as the run's person (runnerIdentity, the one who
//     last activated the workflow) – what goes into the PDF is what they may
//     read (modules/import-export/export-content.ts), the file is stored and attached as they
//     may write. Only the workflow's own workspace; encrypted spaces and
//     journals behind a PIN are refused (as every page action).
//   - Target: the record's Files property (row.update), the end of a
//     document (document.sync), or only the workflow page (the file is
//     passed on: `{{…file.link}}` into an e-mail, an HTTP request …).
//   - Limits: the export queue and the Typst child's limits as for a
//     download; per workspace FLOWPLAN_WORKFLOW_PDFS_PER_HOUR PDFs an hour
//     (0: off). A full queue is retried later, everything else fails the
//     step with the reason.
//   - Loops: the writes carry the run (modules/workflows/context.ts), so a
//     workflow does not trigger itself with its own PDF (unless its
//     settings ask for it), and the cascade depth ends chains of workflows.
//
// Made outside the step's transaction (EXTERNAL_NODES): compiling takes
// seconds; the file is stored and attached in one transaction afterwards.
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { all, one } from "@/modules/platform/db";
import { allow } from "@/modules/platform/action-limits";
import type { PdfTarget } from "@/modules/import-export/pdf-files";
import { workspacePrintPresets } from "@/modules/import-export/print-settings";
import { DEFAULT_PRINT_OPTIONS, PDF_MAX_RECORDS, type PrintOptions } from "@/modules/shared/print-options";
import type { NativePdfSelection } from "@/modules/import-export/export-native-pdf";
import type { Page } from "@/modules/shared/types";
import { renderText, renderValue } from "../placeholders";
import { workflowLimits } from "@/modules/platform/limits";
import { refId } from "./data";
import { databasePage, targetRecord } from "./records";
import { targetPage } from "./pages";
import { dryRun, SAMPLE_TEXT, StepError, type NodeImpl, type NodeRun } from "./types";

// The export modules are loaded on first use: they reach far (the export
// content, the worker pool, modules/api/api.ts) and this module is loaded with the
// engine, early.
const pdfFiles = () => import("@/modules/import-export/pdf-files");

type Config = {
  source: "record" | "page" | "records" | "view";
  record: string;
  page: string;
  children: boolean;
  records: string;
  database?: string;
  view: string;
  template: string;
  preset: string;
  save: "record" | "page" | "workflow";
  field: string;
  targetPage: string;
  replace: boolean;
  fileName: string;
};
type Source = { selection: NativePdfSelection; root: Page; rowId: string | null };

const HOUR = 3_600_000;
export const PDF_LIMIT_KEY = (workspaceId: string) => `workflow-pdf:${workspaceId}`;

// What goes into the PDF, as the run's person may read it.
async function sourceOf(ctx: NodeRun, c: Config): Promise<Source> {
  if (c.source === "page") {
    const page = await targetPage(ctx, c.page, false);
    return { selection: { pageId: page.id, children: !!c.children }, root: page, rowId: null };
  }
  if (c.source === "view") {
    if (!c.database) throw new StepError("Keine Datenbank gewählt.", "validation");
    if (!c.view) throw new StepError("Keine Ansicht gewählt.", "validation");
    const db = await databasePage(ctx, c.database, false);
    return { selection: { pageId: db.id, view: { id: c.view, query: "" } }, root: db, rowId: null };
  }
  if (c.source === "records") {
    const value = c.records.trim() ? renderValue(c.records, ctx.scope) : null;
    const ids = [...new Set((Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value]).map(refId).filter((x): x is string => !!x))];
    if (!ids.length) throw new StepError("Keine Einträge angegeben.", "validation");
    if (ids.includes(SAMPLE_TEXT)) throw new StepError("Die Beispieldaten nennen keine echten Einträge.", "validation");
    if (ids.length > PDF_MAX_RECORDS) throw new StepError(`Höchstens ${PDF_MAX_RECORDS} Einträge in einem PDF.`, "limit");
    const rows = await all<{ id: string; page_id: string }>(`SELECT id,page_id FROM rows WHERE id IN (${ids.map(() => "?").join(",")})`, ...ids);
    const databases = new Set(rows.map((r) => r.page_id));
    if (!rows.length) throw new StepError("Die Einträge gibt es nicht (mehr).", "validation");
    if (databases.size > 1) throw new StepError("Die Einträge eines PDFs stammen aus einer Datenbank.", "validation");
    const db = await databasePage(ctx, rows[0].page_id, false);
    // In the order given; ones that no longer exist are left out.
    const known = new Set(rows.map((r) => r.id));
    return { selection: { pageId: db.id, rowIds: ids.filter((x) => known.has(x)) }, root: db, rowId: null };
  }
  const row = await targetRecord(ctx, c.record);
  const db = await databasePage(ctx, row.page_id, false);
  return { selection: { pageId: db.id, rowId: row.id }, root: db, rowId: row.id };
}

// Where the file goes.
async function targetOf(ctx: NodeRun, c: Config, source: Source): Promise<PdfTarget> {
  if (c.save === "record") {
    if (!source.rowId) throw new StepError("In eine Dateien-Eigenschaft lässt sich nur das PDF eines Eintrags legen.", "validation");
    // The record's database again, writable this time.
    await databasePage(ctx, source.root.id, true);
    return { pageId: source.root.id, rowId: source.rowId, fieldId: c.field || null, replace: !!c.replace };
  }
  if (c.save === "page") {
    const page = c.targetPage.trim() ? await targetPage(ctx, c.targetPage, true) : source.rowId ? null : await targetPage(ctx, source.root.id, true);
    if (!page) throw new StepError("Kein Dokument für die Datei angegeben.", "validation");
    return { pageId: page.id };
  }
  // Only a file of the workflow page, to pass on.
  if (!ctx.workflowPage) throw new StepError("Keine Workflow-Seite.", "validation");
  return { pageId: ctx.workflowPage.id, attach: false };
}

// The print options of the standard layout: a preset of the workspace, its
// default preset, else the defaults.
async function printOptions(ctx: NodeRun, presetId: string): Promise<PrintOptions> {
  const { presets, defaultId } = await workspacePrintPresets(ctx.run.workspaceId);
  const wanted = presetId || defaultId;
  const preset = wanted ? presets.find((p) => p.id === wanted) : undefined;
  if (presetId && !preset) ctx.warn("Die gewählte Druckvorlage gibt es nicht mehr; das PDF nutzt die Standardoptionen.");
  return preset?.options ?? DEFAULT_PRINT_OPTIONS;
}

// The export's refusals as step errors: a full queue is tried again later.
function stepError(error: unknown): never {
  if (error instanceof StepError) throw error;
  if (error instanceof HttpError) {
    if (error.status === 429 || error.status === 503) throw new StepError(error.message, "transient", 60_000);
    if (error.status === 413) throw new StepError(error.message, "limit");
    if (error.status === 403 || error.status === 423) throw new StepError(error.message, "permission");
    if (error.status < 500) throw new StepError(error.message, "validation");
  }
  throw error;
}

export const pdfCreate: NodeImpl = async (ctx) => {
  const c = ctx.config as Config;
  if (!ctx.runner) throw new StepError("Keine ausführende Person.", "permission");
  const runner = ctx.runner;
  const source = await sourceOf(ctx, c);
  const target = await targetOf(ctx, c, source);
  const templateId = c.template.trim() || null;
  if (templateId) {
    const template = await one<{ workspace_id: string; updated_by: string | null; updated_at: number }>("SELECT workspace_id,updated_by,updated_at FROM pdf_templates WHERE id=?", templateId);
    if (!template || template.workspace_id !== ctx.run.workspaceId) throw new StepError("Die PDF-Vorlage gibt es nicht (mehr).", "validation");
    // What runs in the runner's name changes only with an activation
    // (docs/specs/workflows.md §9.1): a template someone else changed since
    // the runner activated the workflow is not compiled over their data.
    if (ctx.run.mode === "live" && template.updated_by !== runner.id) {
      const approved = await one<{ runner_id: string | null; activated_at: number | null; version_at: number | null }>(
        "SELECT w.runner_id,w.activated_at,v.activated_at version_at FROM workflow_runs r JOIN workflows w ON w.page_id=r.page_id LEFT JOIN workflow_versions v ON v.id=r.version_id WHERE r.id=?",
        ctx.run.id,
      );
      const since = approved ? (approved.runner_id === runner.id ? approved.activated_at : approved.version_at) : null;
      if (!since || template.updated_at > since)
        throw new StepError("Die PDF-Vorlage wurde nach dem Aktivieren von jemand anderem geändert. Bitte prüfen und den Workflow neu aktivieren.", "permission");
    }
  }
  const print = templateId ? DEFAULT_PRINT_OPTIONS : await printOptions(ctx, c.preset);
  const fileName = renderText(c.fileName || "", ctx.scope).replace(/\s+/g, " ").trim().slice(0, 200);
  const { checkPdfTarget, makePdf, pdfFileName, storePdf } = await pdfFiles();
  try {
    // The target before anything is made: a refusal costs no compiling.
    await checkPdfTarget(runner, target);
  } catch (error) {
    stepError(error);
  }
  if (dryRun(ctx))
    return {
      port: "out",
      output: {
        wouldCreate: { source: source.selection, template: templateId, save: c.save, target: target.pageId, row: target.rowId ?? null, field: target.fieldId ?? null, fileName: fileName ? pdfFileName(fileName, "") : null },
        file: null,
        pages: 0,
      },
    };
  const limits = await workflowLimits();
  if (!allow(PDF_LIMIT_KEY(ctx.run.workspaceId), limits.pdfsPerHour, HOUR))
    throw new StepError(
      limits.pdfsPerHour ? `Höchstens ${limits.pdfsPerHour} PDFs je Arbeitsbereich und Stunde aus Workflows.` : "PDFs aus Workflows sind auf dieser Instanz abgeschaltet.",
      "limit",
    );
  try {
    // The export queue counts the workspace's workflow PDFs as one owner
    // (modules/platform/worker-pool.ts MAX_PER_OWNER): beyond that the step waits.
    const pdf = await makePdf(runner, { selection: source.selection, print, templateId }, { owner: PDF_LIMIT_KEY(ctx.run.workspaceId) });
    const stored = await storePdf(runner, pdf, target, fileName || null);
    return {
      port: "out",
      output: {
        file: { id: stored.id, name: stored.name, url: stored.url, link: `${appUrl().replace(/\/$/, "")}${stored.url}`, size: stored.size, mime: stored.mime },
        pages: stored.pages,
      },
    };
  } catch (error) {
    stepError(error);
  }
};
