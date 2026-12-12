// The reader's language on the server (pages, layouts, API answers).
import { cookies, headers } from "@/modules/platform/http-context";
import { LOCALE_COOKIE, pickLocale, type Locale } from "@/modules/i18n/i18n";
import { translatorFor } from "@/modules/i18n/i18n-labels";
import { currentUser } from "./auth";
import { fixedLanguage } from "@/modules/platform/user-locale";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";

// A language fixed in the profile wins: the cookie can be stale or doubled
// (flowplan.org shares one with the website and the docs). Its catalogue
// is loaded on return, so translate(locale) and serverT() find it.
export async function requestLocale(): Promise<Locale> {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const fixed = await profileLanguage();
  const locale = fixed ?? pickLocale(cookieStore.get(LOCALE_COOKIE)?.value, headerStore.get("accept-language"));
  await ensureCatalog(locale);
  return locale;
}
async function profileLanguage() {
  try {
    const user = await currentUser();
    return user && !user.demo ? (await fixedLanguage(user.id)) : null;
  } catch {
    return null;
  }
}
// Like useT(): t(de, en), or t(label) for the German tables in lib.
export async function serverT() {
  return translatorFor(await requestLocale());
}
