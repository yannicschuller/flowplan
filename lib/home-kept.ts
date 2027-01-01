// What the start page's widgets showed last, kept in this tab's memory
// (lib/swr-cache.ts): coming back to the start page shows it at once while
// the fresh data loads. Per workspace, for the same day, time zone and
// settings of each widget.
//
// As with pages, nothing from a journal and nothing behind a protection is
// kept: a copy would still show after "Sperren" or once the unlock ran out.
// Such a widget shows its placeholder as before, and so does one that names
// a page which is gone, closed to this person or protected since.
import type { SwrCache } from "./swr-cache";

type Widget = { id: string; kind: string; config: unknown };
type Result = { id: string; kind: string; ok: boolean };
type Kept = { day: string; results: Record<string, { asked: string; pages: string[]; result: Result }> };
type KnownPage = { id: string; parent_id: string | null; kind: string; journal_date?: string | null; protected_at?: string | null; deleted_at?: string | null };
type Place = { workspaceId: string; today: string; zone: string };

const keyOf = (workspaceId: string) => `home:${workspaceId}`;
const dayOf = (place: Place) => `${place.today} ${place.zone}`;
const askedOf = (widget: Widget) => JSON.stringify([widget.kind, widget.config]);

// Which of the workspace's pages a copy may show: those the person sees in
// the tree, without journals, protected pages, the trash and everything
// below them.
function readable(pages: readonly KnownPage[]) {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const open = (id: string) => {
    let page = byId.get(id);
    for (let depth = 0; page && depth < 64; page = page.parent_id ? byId.get(page.parent_id) : undefined, depth++)
      if (page.deleted_at || page.protected_at || page.journal_date || page.kind === "journal") return false;
    return byId.has(id);
  };
  return { known: (id: string) => byId.has(id), open };
}
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
// What an answer calls a page: one that is not in this workspace's tree (a
// timer of another workspace) keeps the widget out as well.
const PAGE = new RegExp(`(?:"pageId":"|[#&?]page=)(${UUID.source})`, "g");

// Requests in the order they started: an answer overtaken by a newer one is
// not kept, nor one from before something was done on the start page.
let started = 0,
  newest = 0;
export const homeRequest = () => ++started;

export function keepHome(cache: SwrCache, run: number, place: Place, widgets: readonly Widget[], results: readonly Result[], pages: readonly KnownPage[]) {
  if (run < newest) return;
  newest = run;
  const { known, open } = readable(pages);
  const kept: Kept = { day: dayOf(place), results: {} };
  for (const result of results) {
    const widget = widgets.find((w) => w.id === result.id);
    if (!widget || !result.ok || widget.kind === "journal") continue;
    const text = JSON.stringify(result);
    const named = [...new Set([...[...(JSON.stringify(widget.config) + text).matchAll(UUID)].map(([id]) => id).filter(known), ...[...text.matchAll(PAGE)].map(([, id]) => id)])];
    if (named.every(open)) kept.results[widget.id] = { asked: askedOf(widget), pages: named, result };
  }
  cache.set(keyOf(place.workspaceId), kept, { policy: "memory" });
}

// Something was done here (a task ticked off): the copy is from before it.
export function forgetHome(cache: SwrCache, workspaceId: string) {
  newest = started + 1;
  cache.delete(keyOf(workspaceId));
}

export function keptHome<R extends Result>(cache: SwrCache, place: Place, widgets: readonly Widget[], pages: readonly KnownPage[]): Record<string, R | undefined> {
  const kept = cache.get<Kept>(keyOf(place.workspaceId))?.value;
  if (!kept || kept.day !== dayOf(place)) return {};
  const { open } = readable(pages);
  return Object.fromEntries(
    widgets.flatMap((w) => {
      const entry = kept.results[w.id];
      return entry?.asked === askedOf(w) && entry.pages.every(open) ? [[w.id, entry.result as R]] : [];
    }),
  );
}
