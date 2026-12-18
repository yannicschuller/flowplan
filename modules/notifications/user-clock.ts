// The person's "Uhrzeit" (#986, modules/shared/clock-pref.ts), kept in users.clock (NULL:
// never chosen – automatic), and the clock their devices last reported
// (#1276, users.device_hours24: 1 – 24 hours, 0 – 12 hours, NULL – none).
// This fork shows 24 hours everywhere (clockHours), so both are kept for
// the apps and the API but do not change the texts.
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { clockHours, clockPrefOf, clockPrefSchema, languageHours, regionalHours24, type ClockHours, type ClockPref } from "@/modules/shared/clock-pref";
import { localeTag, type Locale } from "@/modules/i18n/i18n";
import type { Identity } from "@/modules/shared/types";

type ClockRow = { clock: string | null; device_hours24: number | null };
async function clockRow(userId: string): Promise<ClockRow | undefined> {
  const [row] = await orm.select({ clock: usersTable.clock, device_hours24: usersTable.device_hours24 }).from(usersTable).where(eq(usersTable.id, userId));
  return row;
}
const deviceOf = (row: ClockRow | undefined): boolean | null =>
  row?.device_hours24 === 1 ? true : row?.device_hours24 === 0 ? false : null;

export async function userClock(userId: string) {
  return clockPrefOf((await clockRow(userId))?.clock);
}
export async function setUserClock(user: Identity, clock: z.output<typeof clockPrefSchema>) {
  await orm.update(usersTable).set({ clock: clock === "auto" ? null : clock }).where(eq(usersTable.id, user.id));
  return { clock };
}
// The clock a device of the person reports (PUT /api/me/device-clock): the
// iPhone, iPad and Android app, the desktop app, the browser's regional
// format. Only the last one is kept – the one the person used last.
export async function setDeviceClock(userId: string, hours24: boolean) {
  await orm.update(usersTable).set({ device_hours24: hours24 ? 1 : 0, device_clock_at: Date.now() }).where(eq(usersTable.id, userId));
}
export async function deviceClock(userId: string): Promise<boolean | null> {
  return deviceOf(await clockRow(userId));
}

// The person's clock where it is known without a language: their setting,
// else the clock their devices last reported; null – neither (the caller
// falls back to the device's or the language's, e.g. the Live Activity's
// locale).
export async function personClockHours(userId: string): Promise<ClockHours> {
  const row = await clockRow(userId);
  return clockHours(clockPrefOf(row?.clock), deviceOf(row));
}

// The regional format a request names for the language (Accept-Language
// "en-GB": 24 hours, "en-US": 12), or null.
export function acceptLanguageHours24(locale: Locale, acceptLanguage?: string | null): boolean | null {
  const tags = (acceptLanguage || "").split(",").map((part) => part.split(";")[0].trim()).filter(Boolean);
  return tags.length ? regionalHours24(localeTag(locale), tags) : null;
}

// The clock of texts the server writes for the person (#1157, #1276): their
// setting; on "automatic" the clock their devices last reported (the app's,
// the desktop app's, the browser's regional format – what the person sees
// there), else the regional format their request names (Accept-Language
// "en-GB": 24 hours, "en-US": 12), else what their language uses. Texts
// without a request – push, e-mail, messengers, digests, reminders – thus
// follow the device rather than the language. GET /api/me/clock answers the
// same.
export async function userClockHours(userId: string, locale: Locale, acceptLanguage?: string | null): Promise<ClockHours> {
  return (await resolvedClock(userId, locale, acceptLanguage)).hours;
}
export async function resolvedClock(userId: string, locale: Locale, acceptLanguage?: string | null): Promise<{ clock: ClockPref; hours: ClockHours }> {
  const row = await clockRow(userId);
  const clock = clockPrefOf(row?.clock);
  return { clock, hours: clockHours(clock, deviceOf(row), acceptLanguageHours24(locale, acceptLanguage)) ?? languageHours(localeTag(locale)) };
}

// A visitor without an account (public pages): their request's regional
// format, else the language's.
export function visitorClockHours(locale: Locale, acceptLanguage?: string | null): ClockHours {
  return clockHours("auto", acceptLanguageHours24(locale, acceptLanguage)) ?? languageHours(localeTag(locale));
}
