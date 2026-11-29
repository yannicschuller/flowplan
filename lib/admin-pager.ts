// The pager of the administration's tables (components/settings/admin/
// parts.tsx Pager: users, workspaces – #738).
export const PAGE_SIZES = [25, 50, 100];

// The page buttons: all up to seven pages, else the first, the last and
// the ones around the current page, gaps as null.
export function pageList(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const around = [page - 1, page, page + 1].filter((p) => p > 1 && p < pages);
  if (page <= 3) around.push(2, 3, 4);
  if (page >= pages - 2) around.push(pages - 3, pages - 2, pages - 1);
  const list = [...new Set([1, ...around, pages])].sort((a, b) => a - b);
  return list.flatMap((p, i) => (i && p - list[i - 1] > 1 ? [null, p] : [p]));
}
