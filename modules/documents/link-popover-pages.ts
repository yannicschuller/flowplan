// What the link popover (modules/documents/ui/link-popover.tsx) lists and
// links: the address typed, or pages – the recently changed ones while the
// field is empty, the ones whose title matches once something is typed.
export type LinkPopoverPage = { id: string; title: string; icon: string; updated_at: string; deleted_at?: string | null };
export const LINK_POPOVER_PAGES = 8;

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

// An address to link, or null: http(s), mailto, an app path, or a bare
// domain ("example.com/x" → https://example.com/x). No spaces. A scheme in
// capitals ("HTTPS://", "MAILTO:") comes back in small letters.
export function linkPopoverUrl(query: string): string | null {
  const value = query.trim();
  if (!value || /\s/.test(value)) return null;
  if (/^https?:\/\/[^/]+/i.test(value) || /^mailto:[^@]+@.+/i.test(value)) return value.replace(/^[a-z]+:/i, (scheme) => scheme.toLowerCase());
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i.test(value)) return `https://${value}`;
  return null;
}

// Only the scheme and hostname are case-insensitive. Keep the rest literal.
function titleKey(text: string) {
  return text.trim().replace(/^(?:https?:\/\/)?[a-z0-9.-]+(?=[:/?#]|$)/i, (host) => host.toLowerCase());
}

export function linkPopoverPages<T extends LinkPopoverPage>(pages: readonly T[], query: string, max = LINK_POPOVER_PAGES): T[] {
  const q = fold(query);
  const live = pages.filter((page) => !page.deleted_at);
  const recent = (a: T, b: T) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0);
  if (!q) return [...live].sort(recent).slice(0, max);
  const exactKey = linkPopoverUrl(query) ? titleKey : fold;
  const key = exactKey(query);
  const scored = live
    .map((page) => ({ page, exact: exactKey(page.title) === key, at: fold(page.title).indexOf(q) }))
    .filter((entry) => entry.at >= 0)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || Number(a.at !== 0) - Number(b.at !== 0) || recent(a.page, b.page));
  return scored.slice(0, max).map((entry) => entry.page);
}

// The rows of the list: the address (when what is typed reads as one) and
// the matching pages; a page whose title is exactly what is typed comes
// first, so Enter links the page rather than an address made of its title.
export type LinkPopoverRow<T> = { kind: "url" } | { kind: "page"; page: T };
export function linkPopoverRows<T extends LinkPopoverPage>(hits: readonly T[], query: string, url: string | null): LinkPopoverRow<T>[] {
  const pageRows = hits.map((page): LinkPopoverRow<T> => ({ kind: "page", page }));
  if (!url) return pageRows;
  const q = titleKey(query);
  const exact = pageRows.filter((row) => row.kind === "page" && titleKey(row.page.title) === q);
  return [...exact, { kind: "url" }, ...pageRows.filter((row) => !exact.includes(row))];
}
