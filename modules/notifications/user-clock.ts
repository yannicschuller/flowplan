// The person's "Uhrzeit" (#986, modules/shared/clock-pref.ts), kept in users.clock (NULL:
// never chosen – automatic).
import type { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { clockHours, clockPrefOf, clockPrefSchema, languageHours, regionalHours24, type ClockHours } from "@/modules/shared/clock-pref";
import { localeTag, type Locale } from "@/modules/i18n/i18n";
import type { Identity } from "@/modules/shared/types";

export async function userClock(userId: string) {
  const [user] = await orm.select({ clock: usersTable.clock }).from(usersTable).where(eq(usersTable.id, userId));
  return clockPrefOf(user?.clock);
}
export async function setUserClock(user: Identity, clock: z.output<typeof clockPrefSchema>) {
  await orm.update(usersTable).set({ clock: clock === "auto" ? null : clock }).where(eq(usersTable.id, user.id));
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
