import { z } from "zod";

// "Formatierungsleiste" (#235, Settings → Appearance & language → Editor):
// whether pages and records show the fixed formatting toolbar above the
// text. Hidden, the text menu over a selection (components/text-menu.tsx)
// offers the whole formatting set – as in focus mode – and the rare
// toolbar actions stay in its "…", the block menu and the slash menu. On a
// phone the row docked on the keyboard stays: there it is the keyboard's
// formatting row, not a toolbar over the page. Stored per person on the
// server (users.formatting_toolbar), so the choice follows the person to
// every device: NULL = never chosen, hidden for accounts created since
// 0.17.0; "theme" = never chosen, an account from before (lib/data-steps.ts
// TOOLBAR_DEFAULT_STEP), which keeps the toolbar it always saw.
export const FORMATTING_TOOLBAR_PREFS = ["show", "hide"] as const;
export type FormattingToolbarPref = (typeof FORMATTING_TOOLBAR_PREFS)[number];
// What an editor shows without a value from the server (a shared page, no
// account); an account's own default is storedFormattingToolbar's.
export const DEFAULT_FORMATTING_TOOLBAR: FormattingToolbarPref = "show";
// users.formatting_toolbar of an account from before the toolbar was hidden
// by default, whose owner never chose.
export const TOOLBAR_OF_BEFORE = "theme";
export const formattingToolbarSchema = z.enum(FORMATTING_TOOLBAR_PREFS);

// What a stored value means: anything unknown is the default.
export function formattingToolbarOf(value: unknown): FormattingToolbarPref {
  return value === "hide" ? "hide" : DEFAULT_FORMATTING_TOOLBAR;
}

// What an account's stored value means. A choice always wins. Never chosen,
// the active theme's switch decides (lib/ui-theme.ts formattingToolbar,
// undefined where the theme says nothing), else the account's default:
// shown for accounts from before, hidden for new ones.
export function storedFormattingToolbar(stored: unknown, theme?: "always" | "on-demand"): FormattingToolbarPref {
  if (stored === "show" || stored === "hide") return stored;
  if (theme) return theme === "always" ? "show" : "hide";
  return stored === TOOLBAR_OF_BEFORE ? "show" : "hide";
}

// Whether an editor shows its toolbar: hidden by the setting, except on a
// touch phone, where it docks on the keyboard and holds the formatting the
// system's selection menu does not have.
export function showsFormattingToolbar(pref: FormattingToolbarPref, touchPhone: boolean): boolean {
  return pref === "show" || touchPhone;
}
