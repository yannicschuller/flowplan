// The person's "Uhrzeit" (#986, lib/clock-pref.ts), kept in users.clock (NULL:
// never chosen – automatic).
import { one, run } from "./db";
import { clockHours, clockPrefOf, clockPrefSchema, languageHours, regionalHours24, type ClockHours } from "./clock-pref";
import { localeTag, type Locale } from "./i18n";
import type { Identity } from "./types";

export async function userClock(userId: string) {
  return clockPrefOf((await one<{ clock: string | null }>("SELECT clock FROM users WHERE id=?", userId))?.clock);
}
export async function setUserClock(user: Identity, input: unknown) {
  const clock = clockPrefSchema.parse(input);
  await run("UPDATE users SET clock=? WHERE id=?", clock === "auto" ? null : clock, user.id);
  return { clock };
}

// The clock of texts the server writes for the person (#1157): their
// setting; on "automatic" the regional format their request names
// (Accept-Language "en-GB": 24 hours, "en-US": 12) where there is one,
// else what their language uses.
export async function userClockHours(userId: string, locale: Locale, acceptLanguage?: string | null): Promise<ClockHours> {
  const tag = localeTag(locale);
  const tags = (acceptLanguage || "").split(",").map((part) => part.split(";")[0].trim()).filter(Boolean);
  return clockHours(await userClock(userId), null, tags.length ? regionalHours24(tag, tags) : null) ?? languageHours(tag);
}
