// The address of the page browser (modules/app-shell/ui/browse/browse-screen.tsx):
// #browse (all pages), #browse/<tab> and, for all pages, one space:
// #browse/all/<space>. Here, below the shell, so the history's steps
// (modules/settings-kit/navigation-place.ts) know it too.
export const BROWSE_TABS = ["all", "recents", "favorites"] as const;
export type BrowseTab = (typeof BROWSE_TABS)[number];
export type BrowsePlace = { tab: BrowseTab; spaceId: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isTab = (value: string): value is BrowseTab => BROWSE_TABS.some((tab) => tab === value);

// null: no address of the page browser.
export function parseBrowseHash(fragment: string): BrowsePlace | null {
  const [base, tab, spaceId, ...rest] = fragment.replace(/^#/, "").split("/");
  if (base !== "browse" || rest.length) return null;
  if (tab === undefined) return { tab: "all", spaceId: null };
  if (!isTab(tab)) return null;
  if (spaceId === undefined) return { tab, spaceId: null };
  return tab === "all" && UUID.test(spaceId) ? { tab, spaceId: spaceId.toLowerCase() } : null;
}

// The shortest address of a place, with "#".
export function browseHash(place: Partial<BrowsePlace> = {}): string {
  const tab = place.tab ?? "all";
  if (tab !== "all") return `#browse/${tab}`;
  return place.spaceId ? `#browse/all/${place.spaceId.toLowerCase()}` : "#browse";
}
