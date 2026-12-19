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
// domain ("example.com/x" → https://example.com/x). No spaces.
export function linkPopoverUrl(query: string): string | null {
  const value = query.trim();
  if (!value || /\s/.test(value)) return null;
  if (/^https?:\/\/[^/]+/i.test(value) || /^mailto:[^@]+@.+/i.test(value)) return value;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i.test(value)) return `https://${value}`;
  return null;
}

export function linkPopoverPages<T extends LinkPopoverPage>(pages: readonly T[], query: string, max = LINK_POPOVER_PAGES): T[] {
  const q = fold(query);
  const live = pages.filter((page) => !page.deleted_at);
  const recent = (a: T, b: T) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0);
  if (!q) return [...live].sort(recent).slice(0, max);
  const scored = live
    .map((page) => ({ page, at: fold(page.title).indexOf(q) }))
    .filter((entry) => entry.at >= 0)
    .sort((a, b) => Number(a.at !== 0) - Number(b.at !== 0) || recent(a.page, b.page));
  return scored.slice(0, max).map((entry) => entry.page);
}
