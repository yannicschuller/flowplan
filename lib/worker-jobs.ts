// The jobs a worker thread runs (lib/worker-pool.ts, lib/workers/job-worker.ts):
// the same functions the request thread calls – inside the worker their
// offThread() runs the work right there. Loaded only by the worker (and
// by tests); arguments and results are structured-cloneable.
import { exportMarkdown } from "./markdown-export";
import { exportDocx } from "./export-docx";
import { exportEpub } from "./export-epub";
import { exportPrintHtml } from "./export-pdf";
import { nativePdfSource } from "./export-native-pdf";
import { templatePdfSource } from "./pdf-template-render";
import { exportJira } from "./export-jira";
import { exportConfluence } from "./export-confluence";
import { parseImportData } from "./importers/parse-transfer";
import { searchWorkspace } from "./search-index";
import { queryDatabase } from "./mcp";
import { openedDatabaseJson } from "./page-open";
import { pageGraph, unlinkedMentions } from "./page-graph";
import { viewOrder } from "./row-window";
import { importedDocument } from "./document-import";
import { storedCleanDocument } from "./document-server";
import { checkBackupDatabase } from "./instance-backup";
import { sqliteSnapshot } from "./db-snapshot";
import { archiveHere } from "./archive";

export const workerJobs = {
  "export.markdown": exportMarkdown,
  // The workspace archive's entries: flowplan.json and where its files lie.
  "export.archive": archiveHere,
  "export.docx": exportDocx,
  "export.epub": exportEpub,
  "export.print": exportPrintHtml,
  // The server-side PDF's Typst document (#1205); the compiler runs in a
  // child process of the request thread (lib/typst-pdf.ts).
  "export.nativePdf": nativePdfSource,
  // A PDF template's files (#1206, lib/pdf-template-render.ts).
  "export.templatePdf": templatePdfSource,
  "export.jira": exportJira,
  "export.confluence": exportConfluence,
  "import.parse": parseImportData,
  // The quick search (#383 wave 3), when a thread is free (offThread ifFree).
  "search.workspace": searchWorkspace,
  // MCP query_database (#383 wave 3), the same way.
  "mcp.query_database": queryDatabase,
  // Opening a database (#383 wave 3, lib/page-open.ts), the same way.
  "page.database": openedDatabaseJson,
  // The page graph and the unlinked mentions, which read the texts of the
  // whole workspace, the same way.
  "page.graph": pageGraph,
  "page.mentions": unlinkedMentions,
  // The order of a large database's view that is filtered or sorted by
  // computed cells (lib/row-window.ts), the same way.
  "view.order": viewOrder,
  // Converting an imported text or an imported document into the editor's
  // state (lib/document-import.ts).
  "document.import": importedDocument,
  "document.prepared": storedCleanDocument,
  // The check of a backup's database (PRAGMA integrity_check reads every
  // page) before a restore or on "Prüfen" (lib/backup-catalog.ts, #1390).
  "backup.check": checkBackupDatabase,
  // The copy of the database for backups and moves (lib/db-snapshot.ts).
  "db.snapshot": sqliteSnapshot,
} as const;
export type WorkerJobName = keyof typeof workerJobs;
