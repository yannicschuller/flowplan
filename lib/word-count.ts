// How many words a page's text has, for the focus bar
// (components/focus-bar.tsx). Client-safe, no imports: the bar belongs to
// the app's first code, the editor does not.
export function countWords(html: string) {
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .trim();
  return text ? text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length : 0;
}

// The open editor of a page counts its own text, block by block
// (lib/editor-html.ts). Undefined: no editor shows it, or not yet.
const counters = new Map<string, () => number | undefined>();
export function registerWords(pageId: string, count: () => number | undefined) {
  counters.set(pageId, count);
  return () => {
    if (counters.get(pageId) === count) counters.delete(pageId);
  };
}
export const openWords = (pageId: string) => counters.get(pageId)?.();
