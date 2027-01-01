"use client";
// The document exports (app/api/export/*): a Word file, e-book or PDF to
// download, the combined print view handed to the print dialog.
import { serverMessage } from "@/lib/server-message";
import { flushOpenDocuments } from "@/lib/document-flush";
import { tr } from "@/lib/locale-tag";
import { downloadBlob } from "./ui";
import { withBusyToast } from "./busy-toast";
import { printDocument } from "./print-page";
import { printOptionsQuery, type PrintOptions } from "@/lib/print-options";

export async function fetchExport(url: string, init: RequestInit = {}) {
  await flushOpenDocuments();
  const response = await fetch(url, { credentials: "same-origin", ...init });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(serverMessage(body.error) || tr("Export fehlgeschlagen.", "Export failed."));
  }
  return response;
}
// The file name comes from the server (Content-Disposition), the caller's
// name is the fallback.
export async function downloadExport(url: string, fallbackName: string) {
  await saveAnswer(await fetchExport(url), fallbackName);
}
async function saveAnswer(response: Response, fallbackName: string) {
  const match = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get("Content-Disposition") || "");
  let name = fallbackName;
  if (match)
    try {
      name = decodeURIComponent(match[1]);
    } catch {}
  downloadBlob(name, await response.blob());
}
// "PDF herunterladen" (#1205): the PDF file the server makes, with the
// print options – a page (with sub-pages), a space, a record, chosen
// records (in this order) or the records of a view.
export type PdfTarget =
  | { pageId: string; children?: boolean; rowId?: string; rowIds?: string[]; viewId?: string; query?: string }
  | { spaceId: string };
// `templateId`: a PDF template (#1206) instead of the standard layout.
export async function downloadPdf(target: PdfTarget, options: PrintOptions, fallbackName: string, templateId?: string | null) {
  const response = await fetchExport("/api/export/pdf-file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...target, print: options, ...(templateId ? { templateId } : {}) }),
  });
  await saveAnswer(response, fallbackName);
}
// The combined print view: fetched with the session, then printed – with
// the print options (#215) in the query. The dialog has closed by then, and
// the server needs a while for a large tree or space.
export async function printExport(url: string, options?: PrintOptions) {
  const query = options ? printOptionsQuery(options) : "";
  const html = await withBusyToast(
    tr("Druckansicht wird vorbereitet …", "Preparing the print view …"),
    fetchExport(query ? `${url}&print=${encodeURIComponent(query)}` : url).then((response) => response.text()),
  );
  printDocument(html);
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
export async function exportText(url: string) {
  return await (await fetchExport(url)).text();
}
