"use client";
// The page tree a level at a time (GET /api/navigation, modules/api/navigation.ts)
// and the person's recent pages and favourites (GET /api/navigation/section):
// for screens that must not walk the bootstrap's whole page list. Keyed by
// account, workspace and language (usePanelKey), so another account or
// workspace never sees these answers. Read again whenever the shell's
// bootstrap changes (refreshNavigation): a page moved, trashed or no
// longer readable does not stay listed.
import { z } from "zod";
import { useInfiniteQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/modules/ui/ui/ui";
import { usePanelKey } from "@/modules/ui/ui/query-boundary";

export type NavigationSort = "tree" | "title" | "updated";
export const NAVIGATION_PAGE_SIZE = 50;

const pageRef = z.object({
  key: z.string(),
  id: z.string(),
  kind: z.string(),
  spaceId: z.string(),
  parentKey: z.string().nullable(),
  title: z.string(),
  titleCipher: z.string().optional(),
  icon: z.string(),
  childCount: z.number(),
  updatedAt: z.string(),
  createdBy: z.string(),
  journalDate: z.string().optional(),
});
const recordRef = z.object({
  key: z.string(),
  kind: z.literal("record"),
  databaseId: z.string(),
  rowId: z.string(),
  parentKey: z.string(),
  title: z.string(),
  icon: z.string(),
  childCount: z.number(),
});
// A record first: a page's kind is never "record".
const navigationItem = z.union([recordRef, pageRef]);
export type NavigationPage = z.infer<typeof pageRef>;
export type NavigationRecord = z.infer<typeof recordRef>;
export type NavigationItem = z.infer<typeof navigationItem>;

const levelAnswer = z.object({ parent: z.string(), items: z.array(navigationItem), total: z.number(), nextCursor: z.string().nullable() });
const sectionAnswer = z.object({ name: z.string(), items: z.array(pageRef), nextCursor: z.string().nullable() });

const LEVEL_KEY = "navigation";
const SECTION_KEY = "navigation-section";
const READ = { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, networkMode: "always" } as const;

// One level of the tree (`parent`: "space:<id>", a page id or
// "row:<database>:<record>"), page by page: loadMore (below) while hasNextPage.
export function useNavigationLevel(workspaceId: string, parent: string, sort: NavigationSort, enabled = true) {
  const queryKey = usePanelKey([LEVEL_KEY, workspaceId, parent, sort]);
  const client = useQueryClient();
  const query = useInfiniteQuery({
    ...READ,
    queryKey,
    enabled: !!queryKey[1] && enabled,
    initialPageParam: "",
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ workspace: workspaceId, parent, sort, limit: String(NAVIGATION_PAGE_SIZE) });
      if (pageParam) params.set("cursor", pageParam);
      return levelAnswer.parse(await api(`/api/navigation?${params}`, undefined, {}, signal));
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  // Back to the first page, the loaded ones dropped (a stale cursor).
  return { ...query, restart: () => client.resetQueries({ queryKey, exact: true }) };
}

// The person's recent pages (newest first) or favourites, page by page.
export function useNavigationSection(workspaceId: string, name: "recents" | "favorites", enabled = true) {
  const queryKey = usePanelKey([SECTION_KEY, workspaceId, name]);
  const client = useQueryClient();
  const query = useInfiniteQuery({
    ...READ,
    queryKey,
    enabled: !!queryKey[1] && enabled,
    initialPageParam: "",
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ workspace: workspaceId, name, limit: String(NAVIGATION_PAGE_SIZE) });
      if (pageParam) params.set("cursor", pageParam);
      return sectionAnswer.parse(await api(`/api/navigation/section?${params}`, undefined, {}, signal));
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  // Back to the first page, the loaded ones dropped (a stale cursor).
  return { ...query, restart: () => client.resetQueries({ queryKey, exact: true }) };
}

// The entries before the cursor changed since (409, code stale_cursor,
// modules/api/navigation.ts): the list starts again from its first page.
export const isStaleCursor = (cause: unknown) => cause instanceof ApiError && cause.status === 409 && cause.data?.code === "stale_cursor";

// The next page of a level or section; the key of its first entry, null when
// there is none. A stale cursor drops the loaded pages and reads the list
// from its first page: nothing is skipped, and no row of an older answer
// stays. A failed page moves the focus nowhere.
// The two calls of an infinite query (useNavigationLevel, useNavigationSection) it makes.
type MoreQuery<T> = { fetchNextPage: () => Promise<{ data?: { pages: T[] }; error: Error | null }>; restart: () => Promise<void> };
export async function loadMore<T extends { items: { key: string }[] }>(query: MoreQuery<T>): Promise<string | null> {
  const result = await query.fetchNextPage();
  if (isStaleCursor(result.error)) {
    // The loaded pages go (no title of a page no longer readable stays):
    // the list is read again from its first page.
    await query.restart();
    return null;
  }
  // Failed: no new row to move to.
  if (result.error) return null;
  return result.data?.pages.at(-1)?.items[0]?.key ?? null;
}

// The levels and sections shown are read again (the shell calls it when its
// bootstrap changed: modules/app-shell/ui/shell-data/use-page-data.ts) – moved,
// trashed and no longer readable pages go. Keys: usePanelKey's four parts,
// then the kind.
export function refreshNavigation(client: QueryClient) {
  return client.invalidateQueries({ predicate: (query) => query.queryKey[0] === "account" && (query.queryKey[4] === LEVEL_KEY || query.queryKey[4] === SECTION_KEY) });
}
