import { z } from "zod";
// Whether a page's title looks like a file name or a placeholder (#805):
// "Scan_2026-12-02.pdf", "IMG_1234", "Document (3)", "Ohne Titel", only a
// date, a file extension at the end, long runs of underscores or hex. Next
// to such a title the page shows the chip "Besseren Titel vorschlagen?"
// (modules/documents/ui/page-chrome.tsx) – nothing goes to the AI until it is tapped.
//
// Pure and small: it runs in the shell for every page that is opened.

// Placeholders in the interface languages, with an optional counter
// ("Untitled 2", "Document (3)", "Neue Seite 4").
const PLACEHOLDER =
  /^(?:untitled|ohne titel|unbenannt|neue seite|new page|sans titre|nouvelle page|bez tytułu|nowa strona|sem título|nova página|без названия|новая страница|无标题|未命名|新页面|document|dokument|documento|page|seite|file|datei|scan|copy|kopie|new document|neues dokument)(?:\s*[([]?\d{1,4}[)\]]?)?$/i;
// What cameras, scanners, phones and screenshots call their files.
const DEVICE_NAME = /^(?:img|dsc|dscn|dcim|pxl|mvimg|vid|scan|screenshot|screen ?shot|bildschirmfoto|whatsapp image|photo|foto|image|document|doc|file)[\s_-]*[\d_.\s:-]{3,}/i;
const EXTENSION = /\.(?:pdf|docx?|xlsx?|pptx?|od[tsp]|rtf|txt|md|csv|json|xml|html?|jpe?g|png|gif|heic|heif|webp|tiff?|bmp|svg|eml|msg|zip|mp[34]|m4a|wav|mov)$/i;

export function looksLikeFileName(title: string): boolean {
  const text = title.trim();
  if (!text) return true;
  if (PLACEHOLDER.test(text) || DEVICE_NAME.test(text) || EXTENSION.test(text)) return true;
  // Only a date, a time or a number: "2026-12-02", "02.12.2026", "20261202_101530".
  if (/^[\d\s._:/-]+$/.test(text) && (text.match(/\d/g) || []).length >= 6) return true;
  // Hex or an id: "a3f9c2e1d4b5", a UUID.
  if (/[0-9a-f]{12,}/i.test(text.replace(/-/g, "")) && /\d/.test(text) && /^[\w-]+$/.test(text)) return true;
  // One word glued with underscores: "Rechnung_final_v2", "foo__bar".
  return !/\s/.test(text) && (/__/.test(text) || (text.match(/_/g) || []).length >= 2);
}

// Whether a document's HTML holds something to name: a few characters of
// text, or a file (a page made from an upload holds only its file block).
export const htmlHasContent = (html: string) => /\/api\/files\//.test(html) || html.replace(/<[^>]*>|&nbsp;|\s/g, "").length >= 3;

// The chip dismissed for a page: remembered on this device (the newest 300).
const DISMISSED = "flowplan:title-hint-dismissed";
const dismissedId = z.string();
function dismissedList(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(DISMISSED) || "[]");
    return Array.isArray(list) ? list.filter((id) => dismissedId.safeParse(id).success) : [];
  } catch {
    return [];
  }
}
export const titleHintDismissed = (pageId: string) => dismissedList().includes(pageId);
export function dismissTitleHint(pageId: string) {
  try {
    localStorage.setItem(DISMISSED, JSON.stringify([pageId, ...dismissedList().filter((id) => id !== pageId)].slice(0, 300)));
  } catch {}
}
