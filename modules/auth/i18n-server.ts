// The reader's language on the server (pages, layouts, API answers).
import { cookies, headers } from "@/modules/platform/http-context";
import { LOCALE_COOKIE, pickLocale, type Locale } from "@/modules/i18n/i18n";
import { translatorFor } from "@/modules/i18n/i18n-labels";
import { currentUser } from "./auth";
import { fixedLanguage } from "@/modules/platform/user-locale";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { userClockHours, visitorClockHours } from "@/modules/notifications/user-clock";
import type { ClockHours } from "@/modules/shared/clock-pref";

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
// The reader's clock for times on server-rendered pages (#1276, published
// pages and records, the template gallery): a signed-in person's (their
// setting, their device's), a visitor's from the request's regional format,
// else the language's.
export async function requestClockHours(locale: Locale): Promise<ClockHours> {
  const acceptLanguage = (await headers()).get("accept-language");
  let user: Awaited<ReturnType<typeof currentUser>> = null;
  try {
    user = await currentUser();
  } catch {}
  return user && !user.demo ? await userClockHours(user.id, locale, acceptLanguage) : visitorClockHours(locale, acceptLanguage);
}
