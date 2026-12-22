// The layout switches of a theme (docs/specs/themes.md) and the format's defaults.
// A module of its own without zod, so code that needs only them does not
// carry the theme format (modules/appearance/ui-theme.ts).
//
// The list is upstream's, and a theme file keeps every switch it brings:
// exported, published or installed elsewhere, the theme is unchanged. K-Note
// applies only `formattingToolbar`: its sidebar, top bar, page properties,
// database toolbar and empty pages have a layout of their own, so the other
// switches change nothing here and the editor does not offer them.
export const SWITCH_DEFAULTS = {
  // The sidebar's head as one row, Home and Meetings as text tabs.
  sidebarLayout: "classic",
  // The workspace menu, settings and help in the sidebar's foot.
  sidebarFooter: false,
  // The open place's row grey and bold (K-Note's always is).
  quietActiveRow: false,
  // The fixed formatting toolbar: always, or only on demand (the menu over
  // a selection and the slash menu) – the default for people who did not
  // choose themselves (Settings → Editor → Formatierungsleiste). In a theme
  // without the switch K-Note's own default applies: on demand
  // (themeToolbarDefault in modules/appearance/ui-themes-server.ts).
  formattingToolbar: "always",
  // "+ Tag / + Eigenschaft" of a page without properties: always, or on
  // hovering the page's head (as K-Note always does).
  propertyRow: "always",
  // A database view's tools: a row of chips under the tabs, or icons.
  viewTools: "row",
  // The top bar: as it is, or quiet.
  topbar: "classic",
  // An empty document offers "Loslegen mit" below its first line.
  emptyPageStarters: false,
} satisfies ThemeSwitches;
export type ThemeSwitches = {
  sidebarLayout: "classic" | "plain";
  sidebarFooter: boolean;
  quietActiveRow: boolean;
  formattingToolbar: "always" | "on-demand";
  propertyRow: "always" | "hover";
  viewTools: "row" | "icons";
  topbar: "classic" | "quiet";
  emptyPageStarters: boolean;
};
export const SWITCH_IDS = ["sidebarLayout", "sidebarFooter", "quietActiveRow", "formattingToolbar", "propertyRow", "viewTools", "topbar", "emptyPageStarters"] as const satisfies readonly (keyof ThemeSwitches)[];
export const switchesOf = (raw?: Partial<ThemeSwitches> | null): ThemeSwitches => ({ ...SWITCH_DEFAULTS, ...raw });
