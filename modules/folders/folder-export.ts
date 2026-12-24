// A folder (#1658) in exports: its files as a list. Documents (HTML, PDF,
// EPUB, Word …) get links with name and size; the Markdown ZIP carries the
// files themselves (modules/import-export/markdown-export.ts).
import { all } from "@/modules/platform/db";

export type ExportedFile = { id: string; name: string; size: number };
export const exportedFiles = async (pageId: string): Promise<ExportedFile[]> =>
  (await all<ExportedFile>("SELECT f.id,f.name,f.size FROM files f WHERE f.page_id=? AND f.in_folder=1 AND f.deleted_at IS NULL ORDER BY lower(f.name),f.id", pageId)).map((f) => ({
    id: f.id,
    name: f.name || "Datei",
    size: Number(f.size || 0),
  }));
export const sizeText = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export async function folderExportHtml(pageId: string, empty: string): Promise<string> {
  const files = await exportedFiles(pageId);
  if (!files.length) return `<p><em>${escaped(empty)}</em></p>`;
  return `<ul>${files.map((f) => `<li><p><a href="/api/files/${f.id}">${escaped(f.name)}</a> (${sizeText(f.size)})</p></li>`).join("")}</ul>`;
}
