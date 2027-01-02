"use client";
// The document exports (app/api/export/*, app/api/markdown-export): a Word
// file, e-book, PDF or Markdown to download, the combined print view handed
// to the print dialog. What is small is answered right away; a space or a
// page with its sub-pages is made in the background (lib/stored-exports.ts):
// the browser follows the job and downloads the finished file like any link,
// without holding it in memory. Each export resolves with the call that
// hands it over, for whoever shows its progress (components/export-run.tsx).
import { serverMessage } from "@/lib/server-message";
import { flushOpenDocuments } from "@/lib/document-flush";
import { exportName } from "@/lib/export-name";
import { nativeApp } from "@/lib/native-app";
import { tr } from "@/lib/locale-tag";
import { downloadBlob } from "./ui";
import { cancelImport, waitForJob, type JobStep } from "./import-client";
import { printDocument } from "./print-page";
import { printOptionsQuery, type PrintOptions } from "@/lib/print-options";

export type ExportStage = { share: number | null; step?: JobStep };
// `signal`: cancels it. `onStart`: it runs on the server now and goes on
// when nobody waits for it; `onStage`: how far it is.
export type ExportWatch = { signal?: AbortSignal; onStart?: () => void; onStage?: (stage: ExportStage) => void };
export type HandOver = () => void;

export async function fetchExport(url: string, init: RequestInit = {}) {
  await flushOpenDocuments();
  const response = await fetch(url, { credentials: "same-origin", ...init });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(serverMessage(body.error) || tr("Export fehlgeschlagen. Versuche es noch einmal.", "Export failed. Try again."));
  }
  return response;
}
// Starts the export as a job and resolves with the address of its file.
async function exportedFile(url: string, init: RequestInit, { signal, onStart, onStage }: ExportWatch): Promise<string> {
  signal?.throwIfAborted();
  const started = fetchExport(`${url}${url.includes("?") ? "&" : "?"}background=1`, init).then(async (answer) => ((await answer.json()) as { job: string }).job);
  const cancelled = new Promise<never>((_, reject) =>
    signal?.addEventListener(
      "abort",
      () => {
        reject(signal.reason);
        // Also one whose start is still on its way.
        void started.then(cancelImport).catch(() => {});
      },
      { once: true },
    ),
  );
  const made = async () => {
    const job = await started;
    onStart?.();
    const result = (await waitForJob(job, (share, step) => onStage?.({ share, step }), () => !!signal?.aborted)) as { file: string };
    return `/api/export/file?id=${result.file}`;
  };
  return await Promise.race([made(), cancelled]).catch((error: Error) => {
    throw error.message === "network" ? new Error(tr("Keine Verbindung zum Server.", "No connection to the server.")) : error;
  });
}
// A download of the browser's.
export function downloadAddress(url: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = "";
  document.body.append(link);
  link.click();
  link.remove();
}

// The file name comes from the server (Content-Disposition), the caller's
// name is the fallback.
export async function prepareExport(url: string, fallbackName: string, watch: ExportWatch = {}, init: RequestInit = {}): Promise<HandOver> {
  const response = await fetchExport(url, { ...init, signal: watch.signal });
  const match = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("Content-Disposition") || "");
  let name = fallbackName;
  if (match)
    try {
      name = decodeURIComponent(match[1]);
    } catch {}
  const blob = await response.blob();
  return () => downloadBlob(name, blob);
}
export async function prepareLargeExport(url: string, watch: ExportWatch = {}, init: RequestInit = {}): Promise<HandOver> {
  const address = await exportedFile(url, init, watch);
  // The phone apps' share sheet takes the file itself, under its name.
  return nativeApp()?.saveFile ? await prepareExport(address, "flowplan", watch) : () => downloadAddress(address);
}
export async function downloadExport(url: string, fallbackName: string) {
  (await prepareExport(url, fallbackName))();
}
const posted = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
// Markdown: a page, a database or a record (`title` names the file), as a
// ZIP with its files also with sub-pages or a whole space.
export type MarkdownTarget = { pageId?: string; spaceId?: string; rowId?: string; format: "markdown" | "zip"; includeSubpages?: boolean; history?: boolean };
const MARKDOWN = "/api/markdown-export";
export async function prepareMarkdown(target: MarkdownTarget, title: string, watch: ExportWatch = {}): Promise<HandOver> {
  return target.spaceId || target.includeSubpages
    ? await prepareLargeExport(MARKDOWN, watch, posted(target))
    : await prepareExport(MARKDOWN, `${exportName(title)}.${target.format === "zip" ? "zip" : "md"}`, watch, posted(target));
}
export const pageMarkdown = async (pageId: string, signal?: AbortSignal) => await exportText(MARKDOWN, { ...posted({ pageId, format: "markdown" }), signal });
// "PDF herunterladen" (#1205): the PDF file the server makes, with the
// print options – a page (with sub-pages), a space, a record, chosen
// records (in this order) or the records of a view.
export type PdfTarget =
  | { pageId: string; children?: boolean; rowId?: string; rowIds?: string[]; viewId?: string; query?: string }
  | { spaceId: string };
// `templateId`: a PDF template (#1206) instead of the standard layout.
export async function downloadPdf(target: PdfTarget, options: PrintOptions, fallbackName: string, templateId?: string | null, watch: ExportWatch = {}): Promise<HandOver> {
  const init = posted({ ...target, print: options, ...(templateId ? { templateId } : {}) });
  const large = "spaceId" in target || target.children || target.rowIds || target.viewId;
  return large ? await prepareLargeExport("/api/export/pdf-file", watch, init) : await prepareExport("/api/export/pdf-file", fallbackName, watch, init);
}
// The combined print view: fetched with the session, then printed – with
// the print options (#215) in the query.
export async function printExport(url: string, options?: PrintOptions, watch: ExportWatch = {}): Promise<HandOver> {
  const query = options ? printOptionsQuery(options) : "";
  const address = await exportedFile(query ? `${url}&print=${encodeURIComponent(query)}` : url, {}, watch);
  const html = await (await fetchExport(address, { signal: watch.signal })).text();
  return () => printDocument(html);
}
export const docxUrl = (pageId: string, rowId?: string) => `/api/export/docx?page=${pageId}${rowId ? `&row=${rowId}` : ""}`;
export const pdfUrl = (target: { pageId: string; children: boolean } | { spaceId: string }) =>
  "spaceId" in target ? `/api/export/pdf?space=${target.spaceId}` : `/api/export/pdf?page=${target.pageId}${target.children ? "&children=1" : ""}`;
export const epubUrl = (target: { pageId: string; children: boolean } | { spaceId: string }) =>
  "spaceId" in target ? `/api/export/epub?space=${target.spaceId}` : `/api/export/epub?page=${target.pageId}${target.children ? "&children=1" : ""}`;
// Jira wiki markup and Confluence storage format of a page or record (#221).
export const textExportUrl = (format: "jira" | "confluence", pageId: string, rowId?: string) =>
  `/api/export/${format}?page=${pageId}${rowId ? `&row=${rowId}` : ""}`;
// A text export as text, for the clipboard.
export async function exportText(url: string, init: RequestInit = {}) {
  return await (await fetchExport(url, init)).text();
}
