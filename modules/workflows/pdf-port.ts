// What "PDF erzeugen" (#1207, ./nodes/pdf.ts), its check (./validate.ts) and
// the node's choices (./actions.ts, workflowResources) ask of the PDF export:
// the PDF templates and print presets of a workspace, making a PDF and
// storing it as a file (modules/import-export/pdf-files.ts). import-export
// imports workflows (the journal steps, archives, the Markdown export), so
// workflows may not import it back; modules/import-export/workflow-pdf.ts
// registers the port when it loads, as modules/import-export/nodes/journal.ts
// registers the journal steps: the entries that open the database (the data
// steps, modules/api/data-steps.ts) and the job worker load it.
// Calling it with nothing registered throws, never skips a check or a PDF.
// On globalThis because bundles may hold this module more than once (as in
// ./node-registry.ts).
import type { PoolJobOptions } from "@/modules/platform/worker-pool";
import type { PrintOptions, WorkspacePrintPresets } from "@/modules/shared/print-options";
import type { Identity } from "@/modules/shared/types";

// What goes into the PDF (modules/import-export/export-native-pdf.ts, NativePdfSelection).
export type WorkflowPdfSelection = { pageId?: string; spaceId?: string; children?: boolean; rowId?: string; rowIds?: string[]; view?: { id: string; query?: string } };
// Where the file goes (modules/import-export/pdf-files.ts, PdfTarget).
export type WorkflowPdfTarget = { pageId: string; rowId?: string | null; fieldId?: string | null; replace?: boolean; attach?: boolean };
export type WorkflowPdfFile = { id: string; url: string; name: string; size: number; mime: "application/pdf"; pages: number };
// A PDF template as the node checks it before compiling with it.
export type WorkflowPdfTemplate = { workspaceId: string; databaseId: string | null; updatedBy: string | null; updatedAt: number };
// The choices of the node's settings.
export type WorkflowPdfResources = {
  pdfTemplates: { id: string; name: string; databaseId: string | null; isDefault: boolean }[];
  printPresets: { id: string; name: string; isDefault: boolean }[];
};

export type WorkflowPdfPort = {
  printPresets(workspaceId: string): Promise<WorkspacePrintPresets>;
  template(templateId: string): Promise<WorkflowPdfTemplate | null>;
  resources(user: Identity, workspaceId: string): Promise<WorkflowPdfResources>;
  checkTarget(user: Identity, target: WorkflowPdfTarget): Promise<void>;
  fileName(name: string, fallback: string): string;
  create(
    user: Identity,
    request: { selection: WorkflowPdfSelection; print: PrintOptions; templateId: string | null },
    target: WorkflowPdfTarget,
    fileName: string | null,
    job: PoolJobOptions,
  ): Promise<WorkflowPdfFile>;
};

const holder: typeof globalThis & { flowplanWorkflowPdfPort?: { port: WorkflowPdfPort } } = globalThis;

export function registerWorkflowPdfPort(port: WorkflowPdfPort): void {
  holder.flowplanWorkflowPdfPort = { port };
}

// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const WORKFLOW_PDF_PORT_NOT_REGISTERED = "WORKFLOW_PDF_PORT_NOT_REGISTERED";
export class WorkflowPdfPortNotRegisteredError extends Error {
  readonly code = WORKFLOW_PDF_PORT_NOT_REGISTERED;
  constructor() {
    super('The PDF export of workflows is not registered: import "@/modules/import-export/workflow-pdf" (or "@/modules/api/data-steps") before a workflow makes, checks or offers a PDF (modules/workflows/pdf-port.ts).');
    this.name = "WorkflowPdfPortNotRegisteredError";
  }
}

export function workflowPdfPort(): WorkflowPdfPort {
  const registered = holder.flowplanWorkflowPdfPort;
  if (!registered) throw new WorkflowPdfPortNotRegisteredError();
  return registered.port;
}
