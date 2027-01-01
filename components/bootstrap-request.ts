"use client";
// The workspace's bootstrap as the app reloads it: after every change, when
// the live signal says so and every ten seconds. Its page list comes slim,
// and once the tab has it, as what changed since (lib/page-list.ts); here it
// is whole again. The ETag works as before (apiIfChanged): the same answer
// gives the same object.
//
// Not with an offline copy on this device: the service worker stores the
// answer it sees, and offline the app opens with it – so it has to be the
// whole one, at its plain address.
import { mergePages, wholePages, type PagesDelta, type SlimPages } from "@/lib/page-list";
import type { Bootstrap } from "@/lib/types";

export const PAGES_SINCE_HEADER = "X-Flowplan-Pages-Since";
export type PageListBase = { workspaceId: string; cursor: string; pages: Bootstrap["pages"] };
type Answer = Omit<Bootstrap, "pages"> & { pages?: Bootstrap["pages"]; pagesCursor?: string; pagesSlim?: SlimPages; pagesDelta?: PagesDelta };
type Get = (url: string, headers?: Record<string, string>) => Promise<unknown>;

// The answer with its pages, and the list the next one may build on; null
// when its changes belong to another list than `base`.
export function wholeBootstrap(answer: Answer, base: PageListBase | null = null): { boot: Bootstrap; base: PageListBase | null } | null {
  const { pagesCursor, pagesSlim, pagesDelta, ...rest } = answer;
  const pages = pagesSlim
    ? wholePages<Bootstrap["pages"][number]>(pagesSlim)
    : pagesDelta
      ? pagesDelta.since === base?.cursor && mergePages(base.pages, pagesDelta)
      : answer.pages;
  if (!pages) return null;
  return { boot: { ...rest, pages } as Bootstrap, base: pagesCursor ? { workspaceId: answer.workspace.id, cursor: pagesCursor, pages } : null };
}

// `offlineCopy`: whether this device keeps one.
export function bootstrapRequests(get: Get, offlineCopy: () => Promise<unknown>) {
  let last: PageListBase | null = null;
  const whole = new WeakMap<object, { boot: Bootstrap; base: PageListBase | null }>();
  return {
    // The list the page was rendered with (app/page.tsx).
    begin(base: PageListBase | null) {
      last = base;
    },
    async load(workspaceId: string): Promise<Bootstrap> {
      const url = `/api/bootstrap?workspace=${workspaceId}`;
      if (await offlineCopy().catch(() => true)) return (await get(url)) as Bootstrap;
      // Reloads overlap: what this one asks with is what its answer builds on.
      const base = last?.workspaceId === workspaceId ? last : null;
      const answer = (await get(`${url}&pages=slim`, base ? { [PAGES_SINCE_HEADER]: base.cursor } : {})) as Answer;
      const next = whole.get(answer) ?? wholeBootstrap(answer, base);
      if (!next) {
        last = null;
        return (await get(url)) as Bootstrap;
      }
      whole.set(answer, next);
      last = next.base;
      return next.boot;
    },
  };
}
