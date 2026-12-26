import type { SettingsLevel } from "@/modules/shared/settings-level-types";
import type { DesktopSettingsSection } from "@/modules/ui/desktop-settings";

export type SettingsArea = "settings" | "admin";

export type Text = { de: string; en: string };

// A single setting inside a section, for the search ("Passkeys" finds
// Konto & Sicherheit). `anchor` is the id of an element in the section the
// result scrolls to (#settings/account/passkeys); without it the section
// opens at the top.
//
// Inside the desktop app only (flowplan#1191, modules/ui/desktop-settings.ts):
// `desktopOnly` entries are found only there (their anchor exists only
// there), and `desktop` entries are settings of the app itself – the
// result opens the app's own settings window at that section instead of a
// section here. `mobileOnly` and `mobile` are the same for the iPhone and
// Android app (#1756, modules/ui/native-app.ts openMobileSettings), whose
// settings open as one list.
export type SettingsEntry = { title: Text; keywords?: Text; anchor?: string; level?: SettingsLevel; desktopOnly?: boolean; desktop?: DesktopSettingsSection; mobileOnly?: boolean; mobile?: boolean };

export type SectionMeta = {
  id: string;
  area: SettingsArea;
  group: string;
  // Phosphor icon name, resolved in modules/settings/ui/registry.tsx.
  icon: string;
  title: Text;
  description: Text;
  keywords: Text;
  entries?: SettingsEntry[];
  // The level of the section and, by default, of its entries (#294).
  level?: SettingsLevel;
};
