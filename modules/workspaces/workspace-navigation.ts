import { z } from "zod";
import { isOneOf } from "@/modules/shared/is-one-of";
import { WORKSPACE_PLACES, type WorkspacePlace, type WorkspaceNavigation } from "@/modules/shared/workspace-navigation-types";
export { WORKSPACE_PLACES, type WorkspacePlace, type WorkspaceNavigation } from "@/modules/shared/workspace-navigation-types";
import type { HomeWidgetKind } from "@/modules/shared/home-widget-kinds";

export const NO_NAVIGATION: WorkspaceNavigation = { library: false, hidden: [] };
// Offered ticked when the library mode is switched on: a handbook has no
// tasks of one's own and no diary. The person can change it.
export const LIBRARY_SUGGESTED_HIDDEN: readonly WorkspacePlace[] = ["tasks", "journal"];

export const isWorkspacePlace = <T>(value: T): value is T & WorkspacePlace => isOneOf(WORKSPACE_PLACES, value);
// Known places, each once, in the list's order.
export const placesOf = (list: readonly unknown[] | null | undefined): WorkspacePlace[] => {
  if (!Array.isArray(list)) return [];
  const chosen = new Set(list.filter(isWorkspacePlace));
  return WORKSPACE_PLACES.filter((p) => chosen.has(p));
};

// The stored value read leniently: a JSON string or an object; anything
// else (NULL, broken JSON) is neither. Unknown places (dropped by a later
// version) are left out.
const storedNavigation = z.transform((value): WorkspaceNavigation => {
  let data = value;
  const text = z.string().safeParse(value);
  if (text.success) {
    try {
      data = JSON.parse(text.data);
    } catch {
      return { ...NO_NAVIGATION, hidden: [] };
    }
  }
  if (!z.util.isObject(data)) return { ...NO_NAVIGATION, hidden: [] };
  return { library: data.library === true, hidden: Array.isArray(data.hidden) ? placesOf(data.hidden) : [] };
});
export function navigationOf(value: z.input<typeof storedNavigation>): WorkspaceNavigation {
  return storedNavigation.parse(value);
}
export const isDefaultNavigation = (nav: WorkspaceNavigation) => !nav.library && !nav.hidden.length;

// Whether an entry belonging to `place` (none: always) shows.
export const placeShownIn = (nav: Pick<WorkspaceNavigation, "hidden"> | null | undefined, place: WorkspacePlace | undefined) =>
  !place || !nav?.hidden.includes(place);

// The spaces as they show: with the workspace as a library every space is
// one (`library: 1`), its own choice kept in `own_library` for the space's
// settings; otherwise the spaces as they are.
export type NavigationSpace = { library?: number | boolean | null; own_library?: number };
export function spacesAsShown<S extends NavigationSpace>(spaces: S[], nav: Pick<WorkspaceNavigation, "library"> | null | undefined): S[] {
  if (!nav?.library) return spaces;
  return spaces.map((s) => ({ ...s, library: 1, own_library: s.library ? 1 : 0 }));
}
// A space's own "Als Bibliothek anzeigen", whether or not the workspace
// shows every space as a library.
export const ownLibrary = (space: NavigationSpace) => !!(space.own_library ?? space.library);

// Widgets of the start page that belong to a place: not offered in the
// gallery while the place is hidden; one already placed still shows (#1005). A tasks widget only with "My tasks" as
// its source – one over a database view stays.
type WidgetPlaces = { [Kind in HomeWidgetKind]?: WorkspacePlace };
export const HOME_WIDGET_PLACE: WidgetPlaces = {
  tasks: "tasks",
  journal: "journal",
  study: "study",
};
export function widgetPlace(widget: { kind: HomeWidgetKind; config?: unknown }): WorkspacePlace | undefined {
  if (widget.kind === "tasks" && z.util.isObject(widget.config) && widget.config.source === "view") return undefined;
  return HOME_WIDGET_PLACE[widget.kind];
}
