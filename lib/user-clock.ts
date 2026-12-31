// The person's "Uhrzeit" (#986, lib/clock-pref.ts), kept in users.clock (NULL:
// never chosen – automatic), and the clock their devices last reported
// (#1276, users.device_hours24: 1 – 24 hours, 0 – 12 hours, NULL – none).
import { one, run } from "./db";
import { clockHours, clockPrefOf, clockPrefSchema, languageHours, regionalHours24, type ClockHours, type ClockPref } from "./clock-pref";
import { localeTag, type Locale } from "./i18n";
import type { Identity } from "./types";

type ClockRow = { clock: string | null; device_hours24: number | null };
async function clockRow(userId: string) {
  return one<ClockRow>("SELECT clock,device_hours24 FROM users WHERE id=?", userId);
}
const deviceOf = (row: ClockRow | undefined): boolean | null =>
  row?.device_hours24 === 1 ? true : row?.device_hours24 === 0 ? false : null;

export async function userClock(userId: string) {
  return clockPrefOf((await clockRow(userId))?.clock);
}
export async function setUserClock(user: Identity, input: unknown) {
  const clock = clockPrefSchema.parse(input);
  await run("UPDATE users SET clock=? WHERE id=?", clock === "auto" ? null : clock, user.id);
  return { clock };
}
// The clock a device of the person reports (PUT /api/me/device-clock): the
// iPhone, iPad and Android app, the desktop app, the browser's regional
// format. Only the last one is kept – the one the person used last.
export async function setDeviceClock(userId: string, hours24: boolean) {
  await run("UPDATE users SET device_hours24=?,device_clock_at=? WHERE id=?", hours24 ? 1 : 0, Date.now(), userId);
}
export async function deviceClock(userId: string): Promise<boolean | null> {
  return deviceOf(await clockRow(userId));
}

// The time zone of the device the person used last (#1994, reported the same
// way; null: none yet), for what the server does at a time of day of theirs.
export async function setDeviceZone(userId: string, zone: string) {
  await run("UPDATE users SET device_zone=? WHERE id=?", zone, userId);
}
export async function deviceZone(userId: string): Promise<string | null> {
  return (await one<{ device_zone: string | null }>("SELECT device_zone FROM users WHERE id=?", userId))?.device_zone ?? null;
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
