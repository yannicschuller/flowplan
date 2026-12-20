// The layout switches of a theme (docs/specs/themes.md): their defaults and
// the data attributes they set. A module of its own without zod, so the
// app's bundle carries only this, not the theme format (lib/ui-theme.ts).
// ---- Layout switches ----

// The fixed list. Each is a real option of the components it names (docs:
// Themes); "classic" / false / "always" / "row" is Flowplan's own layout.
export const SWITCH_DEFAULTS = {
  // The sidebar's head as one row (collapse, inbox, new page) without the
  // logo, the workspace card and the "Neue Seite" button; Home and
  // Meetings as text tabs, then plain rows (My tasks, New page).
  sidebarLayout: "classic" as "classic" | "notion",
  // The workspace menu, settings, help and "Mehr" in one row at the
  // sidebar's foot instead of the workspace card at its top.
  sidebarFooter: false,
  // The open place's row grey and bold, quiet section titles.
  quietActiveRow: false,
  // The fixed formatting toolbar: always, or only on demand (the menu over
  // a selection and the slash menu) – the default for people who did not
  // choose themselves (Settings → Editor → Formatierungsleiste).
  formattingToolbar: "always" as "always" | "on-demand",
  // "+ Tag / + Eigenschaft" of a page without properties: always, or on
  // hovering or focusing the page's head.
  propertyRow: "always" as "always" | "hover",
  // A database view's filter, sort and tools: a row of chips under the
  // tabs, or icons next to the tabs (the chips open from the funnel).
  viewTools: "row" as "row" | "icons",
  // The top bar: as it is, or quiet – "Bearbeitet vor …", "Teilen" as text,
  // a button to copy the link, no workspace name in the path.
  topbar: "classic" as "classic" | "quiet",
  // An empty document offers "Loslegen mit" – database, templates, import,
  // more – below its first line.
  emptyPageStarters: false,
};
export type ThemeSwitches = typeof SWITCH_DEFAULTS;
export const SWITCH_IDS = Object.keys(SWITCH_DEFAULTS) as (keyof ThemeSwitches)[];
export const switchesOf = (raw?: Partial<ThemeSwitches> | null): ThemeSwitches => ({ ...SWITCH_DEFAULTS, ...(raw || {}) });

// The data attributes of the layout switches on <html> and the app's root
// (app/ui-theme.css); none for Flowplan's own layout, so nothing changes.
export function switchAttributes(raw?: Partial<ThemeSwitches> | null): Record<string, string> {
  const s = switchesOf(raw);
  const out: Record<string, string> = {};
  if (s.sidebarLayout !== "classic") out["data-ui-sidebar"] = s.sidebarLayout;
  if (s.sidebarFooter) out["data-ui-sidebar-footer"] = "";
  if (s.quietActiveRow) out["data-ui-active-row"] = "quiet";
  if (s.propertyRow !== "always") out["data-ui-property-row"] = s.propertyRow;
  if (s.viewTools !== "row") out["data-ui-view-tools"] = s.viewTools;
  if (s.topbar !== "classic") out["data-ui-topbar"] = s.topbar;
  return out;
}
export const SWITCH_ATTRIBUTES = ["data-ui-sidebar", "data-ui-sidebar-footer", "data-ui-active-row", "data-ui-property-row", "data-ui-view-tools", "data-ui-topbar"] as const;
