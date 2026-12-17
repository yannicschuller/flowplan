"use client";
// The page tree a level at a time (GET /api/navigation, modules/api/navigation.ts)
// and the person's recent pages and favourites (GET /api/navigation/section):
// for screens that must not walk the bootstrap's whole page list. Keyed by
// account, workspace and language (usePanelKey), so another account or
// workspace never sees these answers.
import { z } from "zod";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@/modules/ui/ui/ui";
import { usePanelKey, usePanelQuery } from "@/modules/ui/ui/query-boundary";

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
const sectionAnswer = z.object({ name: z.string(), items: z.array(pageRef) });

const READ = { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, networkMode: "always" } as const;

// One level of the tree (`parent`: "space:<id>", a page id or
// "row:<database>:<record>"), page by page: fetchNextPage while hasNextPage.
export function useNavigationLevel(workspaceId: string, parent: string, sort: NavigationSort, enabled = true) {
  const queryKey = usePanelKey(["navigation", workspaceId, parent, sort]);
  return useInfiniteQuery({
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
}

// The person's recent pages (newest first) or favourites.
export function useNavigationSection(workspaceId: string, name: "recents" | "favorites", limit = NAVIGATION_PAGE_SIZE, enabled = true) {
  return usePanelQuery(
    ["navigation-section", workspaceId, name, limit],
    async (signal) => sectionAnswer.parse(await api(`/api/navigation/section?${new URLSearchParams({ workspace: workspaceId, name, limit: String(limit) })}`, undefined, {}, signal)).items,
    enabled,
  );
}
