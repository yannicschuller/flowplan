import type { ThemeFont } from "./workspace-look";

// The theme the bootstrap carries (docs/specs/themes.md): types only, so
// shared/types.ts need not import the theme format, which is checked in
// modules/appearance/ui-theme.ts (themeFileSchema gives the same shape).
type ModeColors = { bg: string; surface: string; sidebar: string; hover?: string | undefined; border: string; text: string; secondary: string; muted: string; accent: string };
type LocalText = { de?: string | undefined; en?: string | undefined };
export type BootThemeFile = {
  format: "flowplan.theme";
  version: 1;
  name: LocalText;
  description?: LocalText | undefined;
  author?: { name: string } | undefined;
  tokens: {
    colors: { light: ModeColors; dark: ModeColors };
    fonts?: { ui?: string | undefined; display?: string | undefined; mono?: string | undefined } | undefined;
    type?:
      | {
          base?: number | undefined;
          sidebar?: number | undefined;
          section?: number | undefined;
          doc?: number | undefined;
          docLeading?: number | undefined;
          title?: number | undefined;
          titleWeight?: number | undefined;
          titleTracking?: number | undefined;
        }
      | undefined;
    density?: { sidebarRow?: number | undefined; control?: number | undefined } | undefined;
    radius?: { panel?: number | undefined; control?: number | undefined } | undefined;
    spacing?: number | undefined;
  };
  switches: {
    sidebarLayout?: "classic" | "plain" | undefined;
    sidebarFooter?: boolean | undefined;
    quietActiveRow?: boolean | undefined;
    formattingToolbar?: "always" | "on-demand" | undefined;
    propertyRow?: "always" | "hover" | undefined;
    viewTools?: "row" | "icons" | undefined;
    topbar?: "classic" | "quiet" | undefined;
    emptyPageStarters?: boolean | undefined;
  };
};

// Its file (null: K-Note's own look), where the choice comes from, both
// choices, the page background in both modes (for the desktop and mobile
// apps' start screen) and the uploaded faces it uses.
export type BootTheme = {
  id: string;
  source: "person" | "workspace" | "default";
  theme: BootThemeFile | null;
  choice: string | null;
  workspaceDefault: string | null;
  background: { light: string; dark: string } | null;
  fonts: ThemeFont[];
};
