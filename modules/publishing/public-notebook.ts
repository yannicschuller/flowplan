// The sheets of a published notebook (publishing/ui/public-page.tsx). Verbatim
// from modules/notebooks/ink-export.ts, which stays free of the publication so
// notebooks need no import of publishing.
import { exportSheetPaper } from "@/modules/notebooks/sheet-paper";
import { paperImageOf, paperLayout, paperSvg } from "@/modules/shared/notebook-paper";
import { notebookPaper, notebookSheets } from "@/modules/notebooks/notebook-read";
import { pageInkDocs } from "@/modules/notebooks/page-ink-store";
import { inkSvg } from "@/modules/notebooks/ink/svg";
import { inkFiles } from "@/modules/shared/ink/model";
import { ct } from "@/modules/platform/content-locale";
import { publicFile } from "./publication";
import type { Page } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";

// The sheets of a published notebook: pictures, or the published PDF page
// with the ink over it.
export async function publicNotebookSheets(page: Pick<Page, "id" | "title">, token: string) {
  const defaults = await notebookPaper(page.id);
  const inks = await pageInkDocs(page.id);
  return await mapAsync(await notebookSheets(page.id), async (sheet, index) => {
    const items = inks.get(sheet.id)?.doc.pages[sheet.id] || [];
    const { paper, size } = exportSheetPaper(defaults, sheet);
    const label = ct(`Blatt ${index + 1}`, `Sheet ${index + 1}`);
    // Files of the published page only (pictures, own paper, PDF pages).
    const shared = new Map<string, string | null>();
    const shareUrl = async (file: string) => {
      if (!shared.has(file)) {
        try {
          await publicFile(token, file);
          shared.set(file, `/api/share/${token}/files/${file}`);
        } catch {
          shared.set(file, null);
        }
      }
      return shared.get(file)!;
    };
    for (const file of inkFiles(items)) await shareUrl(file);
    const imageHref = (file: string) => shared.get(file) ?? null;
    let src: string | null = null;
    if (sheet.background) src = await shareUrl(sheet.background.file);
    if (sheet.background && src)
      return { id: sheet.id, label, ...size, background: { src, page: sheet.background.page }, ink: inkSvg(items, size, { title: label, imageHref }) };
    // An own template that is a PDF page: drawn like a PDF background.
    const own = !sheet.background ? paperImageOf(paper) : null;
    if (own) await shareUrl(own.file);
    const ownSrc = own ? shared.get(own.file) : null;
    if (own?.kind === "pdf" && ownSrc)
      return { id: sheet.id, label, ...size, background: { src: ownSrc, page: 1 }, ink: inkSvg(items, size, { title: label, imageHref }) };
    const layout = paperLayout(paper, size);
    return { id: sheet.id, label, ...size, svg: inkSvg(items, size, { paper: paperSvg(layout, { imageHref }), title: label, dark: paper.color === "dark", imageHref }) };
  });
}
