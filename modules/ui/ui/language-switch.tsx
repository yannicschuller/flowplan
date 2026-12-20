"use client";
// The language switch of the sign-in page, cut out of modules/i18n/ui/i18n.tsx
// (upstream components/i18n.tsx; .claude/skills/sync-upstream/redirects.json):
// it is a dropdown menu (modules/ui/ui/dropdown-menu.tsx), which the base
// layer i18n may not import.
import { useHydrated } from "@tanstack/react-router";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { CaretDown, Check } from "@phosphor-icons/react";
import { LANGUAGES, LOCALES, isLocale } from "@/modules/i18n/i18n";
import { setLocale, useLocale, useT } from "@/modules/i18n/ui/i18n";

// "🇩🇪 DE ▾": a small menu of all languages (flag and own name), so the
// switch keeps its size however many languages there are.
export function LanguageSwitch({ className }: { className?: string }) {
  const hydrated = useHydrated();
  const locale = useLocale();
  const t = useT();
  return (
    <Dropdown.Root modal={false}>
      {/* The name contains the visible code (WCAG 2.5.3): "Sprache: Deutsch – DE". */}
      <Dropdown.Trigger disabled={!hydrated} className={className} aria-label={`${t("Sprache", "Language")}: ${LANGUAGES[locale].name} – ${locale.toUpperCase()}`}>
        <span aria-hidden>{LANGUAGES[locale].flag}</span>
        {locale.toUpperCase()}
        <CaretDown size={11} aria-hidden />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent className="dropdown language-menu" sheetTitle={t("Sprache", "Language")} side="top" align="end" sideOffset={6} collisionPadding={safeCollisionPadding()}>
          <Dropdown.RadioGroup value={locale} onValueChange={(l) => isLocale(l) && l !== locale && setLocale(l)}>
            {LOCALES.map((l) => (
              <Dropdown.RadioItem key={l} value={l} lang={l} className="dropdown-item">
                <span className="language-flag" aria-hidden>{LANGUAGES[l].flag}</span>
                <span>{LANGUAGES[l].name}</span>
                <Dropdown.ItemIndicator className="language-check">
                  <Check size={14} aria-hidden />
                </Dropdown.ItemIndicator>
              </Dropdown.RadioItem>
            ))}
          </Dropdown.RadioGroup>
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
