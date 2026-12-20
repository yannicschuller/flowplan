// The active theme (docs/specs/themes.md, lib/ui-theme.ts) as a style
// element: its tokens as CSS variables on the root for light and dark, and
// the bundled faces it uses. Rendered on the server with the page (no
// flash of Flowplan's look) and again when the theme changes; nothing for
// "Flowplan". Works in server and client components alike.
import { uiThemeCss } from "@/lib/ui-theme-css";
import type { ThemeFile } from "@/lib/ui-theme";
import { appFontUrl, fontFaceRule, type ThemeFont } from "@/lib/workspace-theme";

export function UiThemeStyle({ theme, fonts = [] }: { theme: ThemeFile | null | undefined; fonts?: ThemeFont[] }) {
  const css = uiThemeCss(theme, fonts);
  if (!css) return null;
  const faces = fonts.map((f) => fontFaceRule(f, appFontUrl(f.id))).join("\n");
  return <style data-ui-theme="" dangerouslySetInnerHTML={{ __html: faces ? `${css}\n${faces}` : css }} />;
}
