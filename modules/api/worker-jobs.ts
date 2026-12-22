// The jobs a worker thread runs (modules/platform/worker-pool.ts, modules/api/workers/job-worker.ts):
// the same functions the request thread calls – inside the worker their
// offThread() runs the work right there. Loaded only by the worker (and
// by tests); arguments and results are structured-cloneable.
import { exportMarkdown } from "@/modules/import-export/markdown-export";
import { exportDocx } from "@/modules/import-export/export-docx";
import { exportEpub } from "@/modules/import-export/export-epub";
import { exportPrintHtml } from "@/modules/import-export/export-pdf";
import { nativePdfSource } from "@/modules/import-export/export-native-pdf";
import { templatePdfSource } from "@/modules/import-export/pdf-template-render";
import { exportJira } from "@/modules/import-export/export-jira";
import { exportConfluence } from "@/modules/import-export/export-confluence";
import { parseImportData } from "@/modules/import-export/importers/parse-transfer";
import { searchWorkspace } from "@/modules/search/search-index";
import { queryDatabase } from "@/modules/mcp/mcp";
import { openedDatabaseJson } from "@/modules/databases/page-open";
import { importedDocument } from "@/modules/import-export/document-import";
import { storedCleanDocument } from "@/modules/document-model/document-server";
import { checkBackupDatabase } from "@/modules/admin/instance-backup";

export const workerJobs = {
  "export.markdown": exportMarkdown,
  "export.docx": exportDocx,
  "export.epub": exportEpub,
  "export.print": exportPrintHtml,
  // The server-side PDF's Typst document (#1205); the compiler runs in a
  // child process of the request thread (modules/import-export/typst-pdf.ts).
  "export.nativePdf": nativePdfSource,
  // A PDF template's files (#1206, modules/import-export/pdf-template-render.ts).
  "export.templatePdf": templatePdfSource,
  "export.jira": exportJira,
  "export.confluence": exportConfluence,
  "import.parse": parseImportData,
  // The quick search (#383 wave 3), when a thread is free (offThread ifFree).
  "search.workspace": searchWorkspace,
  // MCP query_database (#383 wave 3), the same way.
  "mcp.query_database": queryDatabase,
  // Opening a database (#383 wave 3, modules/databases/page-open.ts), the same way.
  "page.database": openedDatabaseJson,
  // Converting an imported text or an imported document into the editor's
  // state (modules/import-export/document-import.ts).
  "document.import": importedDocument,
  "document.prepared": storedCleanDocument,
  // The check of a backup's database (PRAGMA integrity_check reads every
  // page) before a restore or on "Prüfen" (modules/admin/backup-catalog.ts, #1390).
  "backup.check": checkBackupDatabase,
} as const;
export type WorkerJobName = keyof typeof workerJobs;
// The names offThread() takes (modules/platform/job-worker-registry.ts): platform
// does not import this file, it learns the jobs from this declaration.
type Jobs = typeof workerJobs;
declare module "@/modules/platform/job-worker-registry" {
  interface WorkerJobs extends Jobs {}
}
