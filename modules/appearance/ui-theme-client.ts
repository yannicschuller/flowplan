// The page background of the active theme (docs/specs/themes.md) on <html>
// (data-theme-bg-light / -dark): what the desktop and mobile apps may read
// for their start screen. Set from the bootstrap
// (modules/app-shell/ui/preferences/use-shell-preferences.ts), gone when the
// app is left. Upstream also mirrors the layout switches here; K-Note has a
// layout of its own (modules/appearance/ui-theme-switches.ts).
export function setThemeBackground(background: { light: string; dark: string } | null | undefined) {
  const root = document.documentElement;
  if (background) {
    root.dataset.themeBgLight = background.light;
    root.dataset.themeBgDark = background.dark;
  } else {
    delete root.dataset.themeBgLight;
    delete root.dataset.themeBgDark;
  }
}
