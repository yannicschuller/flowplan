"use client";
// A theme as a small picture (its colours in light and dark) and its name as
// shown to people: Settings → Themes and the introduction's first screen.
import { useCallback } from "react";
import { FLOWPLAN_THEME, themeName, type ThemeEntry, type ThemeFile } from "@/modules/appearance/ui-theme";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";

export function ThemeSwatch({ theme }: { theme: ThemeFile }) {
  return (
    <span className="inline-flex flex-none gap-0.5 overflow-hidden rounded-(--radius-sm) border border-border" aria-hidden>
      {(["light", "dark"] as const).map((mode) => {
        const c = theme.tokens.colors[mode];
        return (
          <svg key={mode} viewBox="0 0 48 32" width="48" height="32" className="block">
            <rect width="48" height="32" fill={c.bg} />
            <rect width="14" height="32" fill={c.sidebar} />
            <rect x="19" y="7" width="22" height="3" rx="1.5" fill={c.text} />
            <rect x="19" y="14" width="16" height="2" rx="1" fill={c.muted} />
            <rect x="19" y="21" width="12" height="5" rx="2" fill={c.accent} />
          </svg>
        );
      })}
    </span>
  );
}

// Built-in names are in the catalogues (modules/appearance/ui-theme.ts); the others as written.
export function useThemeName() {
  const t = useT();
  const locale = useLocale();
  return useCallback(
    (e: Pick<ThemeEntry, "id" | "scope" | "theme">) => {
      const theme = e.theme ?? FLOWPLAN_THEME;
      // "Clear" is also a button ("Leeren"); a theme file's name carries no context.
      if (e.scope === "builtin" && e.id === "clear") return t("Klar", "Clear||theme");
      return e.scope === "builtin" ? t(theme.name.de || theme.name.en || "", theme.name.en || "") : themeName(theme, locale);
    },
    [t, locale],
  );
}
