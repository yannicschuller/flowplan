// What the last refresh of the offline copy could not store (#1741), for
// Settings → Offline & devices: how many items, and the pages they belong to.
import { APP_FILES, type OfflineFailed } from "./offline-plan";

// `page` null: the app itself (its page or its files). `status`: the
// server's error, when it answered with one.
export type MissedPage = { page: string | null; status?: number };
export type Missed = { count: number; pages: MissedPage[] };
export type MissedItems = { open: Missed; large: Missed };

const isApp = (item: OfflineFailed) => item.url === "/" || item.url === APP_FILES;
function group(items: OfflineFailed[]): Missed {
  const pages = new Map<string, MissedPage>();
  for (const item of items) {
    const page = isApp(item) ? null : (item.page ?? /^\/api\/pages\/([^/?]+)/.exec(item.url)?.[1] ?? "").toLowerCase();
    const known = pages.get(page ?? "app");
    if (!known) pages.set(page ?? "app", item.status ? { page, status: item.status } : { page });
    else if (!known.status && item.status) known.status = item.status;
  }
  // The app counts once, however many of its files are missing.
  const app = items.filter(isApp).length;
  return { count: items.length - app + (app ? 1 : 0), pages: [...pages.values()] };
}
// `open`: asked for again by the next refresh. `large`: more than the iPhone
// and iPad app keeps of one item – they need a connection.
export function missedItems(failed: OfflineFailed[] | undefined): MissedItems {
  const list = Array.isArray(failed) ? failed : [];
  return { open: group(list.filter((item) => item.reason !== "size")), large: group(list.filter((item) => item.reason === "size")) };
}
