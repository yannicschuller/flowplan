"use client";
// The language in the browser: provided by the root layout, switchable.
// Switching stores the choice in a cookie for a year and reloads, so server
// and client render the same language.
import { safeCollisionPadding } from "./safe-area";
import { MenuContent } from "./menu-sheet";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { CaretDown, Check } from "@phosphor-icons/react";
import { LANGUAGES, LOCALES, LOCALE_COOKIE, isLocale, translate, type Locale } from "@/lib/i18n";
import { translateLabel } from "@/lib/i18n-labels";
import { onWholeCatalog } from "@/lib/i18n-whole";
import { saveStatusLabel, saveStatusOf, type SaveStatus } from "@/lib/save-status";

const LocaleContext = createContext<Locale>("de");

// Counts up when the rest of the catalogue arrived on a public page
// (lib/i18n-whole.ts): a text that was missing is drawn again.
const TextsContext = createContext(0);

export function LocaleProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  const [texts, setTexts] = useState(0);
  useEffect(() => onWholeCatalog(() => setTexts((n) => n + 1)), []);
  return (
    <LocaleContext.Provider value={locale}>
      <TextsContext.Provider value={texts}>{children}</TextsContext.Provider>
    </LocaleContext.Provider>
  );
}
export function useLocale() {
  return useContext(LocaleContext);
}
// t("Anmelden", "Sign in"); t(label) alone translates a label from the
// German tables in lib (operators, rollups, formats …).
// The same function for as long as the language stays: effects that list
// `t` as a dependency must not run again on every render (the sign-in
// methods reloaded themselves in a loop – about 200,000 requests a day while
// the account settings were open).
export function useT() {
  const locale = useContext(LocaleContext);
  const texts = useContext(TextsContext);
  return useMemo(() => {
    void texts;
    const pick = translate(locale);
    return (de: string, en?: string) => (en === undefined ? translateLabel(de, locale) : pick(de, en));
  }, [locale, texts]);
}
// Stores the language for this address. Copies of the cookie for parent
// domains (flowplan.org shares one with the website and the docs) are
// removed, so the server never reads an older one.
export function writeLocaleCookie(locale: Locale | null) {
  const parts = location.hostname.split(".");
  for (let i = 0; i < parts.length - 1; i++)
    document.cookie = `${LOCALE_COOKIE}=; path=/; max-age=0; samesite=lax; domain=${parts.slice(i).join(".")}`;
  document.cookie = `${LOCALE_COOKIE}=${locale ?? ""}; path=/; max-age=${locale ? 31536000 : 0}; samesite=lax`;
}
export function setLocale(locale: Locale) {
  writeLocaleCookie(locale);
  location.reload();
}
// Back to the browser's language.
export function clearLocale() {
  writeLocaleCookie(null);
  location.reload();
}
// "🇩🇪 DE ▾": a small menu of all languages (flag and own name), so the
// switch keeps its size however many languages there are.
export function LanguageSwitch({ className }: { className?: string }) {
  const locale = useLocale();
  const t = useT();
  return (
    <Dropdown.Root modal={false}>
      {/* The name contains the visible code (WCAG 2.5.3): "Sprache: Deutsch – DE". */}
      <Dropdown.Trigger className={className} aria-label={`${t("Sprache", "Language")}: ${LANGUAGES[locale].name} – ${locale.toUpperCase()}`}>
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

// Saving states travel through the app as keys (lib/save-status.ts) and are
// put into words only where they are shown. Callers that still report the
// German words get the same labels; anything else is shown as it is.
export function useStatusLabel() {
  const locale = useLocale();
  const pick = translate(locale);
  return (status: SaveStatus | string) => {
    const known = saveStatusOf(status);
    return known ? saveStatusLabel(known, pick) : status;
  };
}

