"use client";
// The active theme (docs/specs/themes.md, modules/appearance/ui-theme.ts) as a style
// element: its tokens as CSS variables on the root for light and dark, and
// the bundled faces it uses. Rendered on the server with the page (no
// flash of K-Note's look) and again when the theme changes; nothing for
// "K-Note".
import { useSubscription } from "@/modules/ui/ui/effects";
import { syncThemeColor } from "@/modules/appearance/theme";
import { uiThemeCss } from "@/modules/appearance/ui-theme-css";
import type { ThemeFile } from "@/modules/appearance/ui-theme";
import { appFontUrl, fontFaceRule, type ThemeFont } from "@/modules/appearance/workspace-theme";

export function UiThemeStyle({ theme, fonts = [] }: { theme: Pick<ThemeFile, "tokens"> | null | undefined; fonts?: ThemeFont[] }) {
  const css = uiThemeCss(theme, fonts);
  // The browser's and the apps' bars in the theme's background: here, not
  // where the theme is chosen, because this part may load after that; and
  // once more when the theme is gone.
  useSubscription(() => {
    if (css) syncThemeColor();
    return () => syncThemeColor();
  }, [css]);
  if (!css) return null;
  const faces = fonts.map((f) => fontFaceRule(f, appFontUrl(f.id))).join("\n");
  return <style data-ui-theme="" dangerouslySetInnerHTML={{ __html: faces ? `${css}\n${faces}` : css }} />;
}
