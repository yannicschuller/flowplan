// Text, Markdown or HTML turned into a page's document on a request
// (command page.import, the importers): within the limits of
// modules/import-export/document-limits.ts, and – for more than a short text – in a worker
// thread (modules/platform/worker-pool.ts), so the thread that answers everyone keeps
// turning while the document is converted.
import { cleanHtml, escaped, storedCleanDocument, storedDocument, type StoredHtml } from "@/modules/document-model/document-server";
import { markdownHtml } from "@/modules/document-model/markdown-import";
import { assertDocumentFits } from "./document-limits";
import { offThread, type PoolJobOptions } from "@/modules/platform/worker-pool";

export type ImportFormat = "html" | "markdown" | "text";
// Up to this many characters the conversion stays on the request thread
// (a few milliseconds); longer texts go to a worker thread.
export const CONVERT_HERE = 10_000;

// The stored HTML and the editor state of an imported text (the worker job
// "document.import"). HTML is counted before it is cleaned as well, so that
// not even the cleaning runs on a text beyond the limits.
export function importedDocument(format: ImportFormat, text: string) {
  if (format === "html") assertDocumentFits(text);
  const html =
    format === "html" ? cleanHtml(text) : format === "markdown" ? markdownHtml(text) : `<p>${escaped(text).replaceAll("\n", "</p><p>")}</p>`;
  assertDocumentFits(html);
  return storedDocument(html);
}
// The same, in a worker thread for longer texts: queued like an export, at
// most a few per person (`job.owner`, 429 beyond).
export async function importDocument(format: ImportFormat, text: string, job: PoolJobOptions = {}) {
  if (text.length <= CONVERT_HERE) return importedDocument(format, text);
  return await offThread("document.import", [format, text], async () => importedDocument(format, text), job);
}
// The stored HTML and editor state of a document the importers prepared
// (cleaned HTML, within the limits): in a worker thread when one is free,
// else here.
export async function preparedDocument(clean: string): Promise<StoredHtml> {
  if (clean.length <= CONVERT_HERE) return storedCleanDocument(clean);
  return await offThread("document.prepared", [clean], async () => storedCleanDocument(clean), { ifFree: true });
}
