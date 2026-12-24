// Words of the booking pages and their settings (#1655). Client-safe.
import type { HolidayKey } from "@/modules/appointments/holidays";
import type { PlaceKind } from "@/modules/appointments/shared";

type T = (de: string, en: string) => string;
export function durationLabel(minutes: number, t: T) {
  const h = Math.floor(minutes / 60),
    m = minutes % 60;
  const min = t(`${m} Min.`, `${m} min`);
  if (!h) return min;
  const hours = t(`${h} Std.`, `${h} h`);
  return m ? `${hours} ${min}` : hours;
}
// What visitors read: which kind of place, not where.
export const placeLabel = (kind: PlaceKind, t: T) => ({ call: t("Videoanruf", "Video call"), link: t("Videoanruf", "Video call"), phone: t("Telefon", "Phone"), address: t("Vor Ort", "In person") })[kind];
// A public holiday's name (modules/appointments/holidays.ts): those every country
// shares are translated, the others keep the name they have at home.
export function holidayName(name: string, t: T): string {
  const shared = {
    "new-year": t("Neujahr", "New Year’s Day"),
    epiphany: t("Heilige Drei Könige", "Epiphany"),
    "saint-joseph": t("Josefstag", "Saint Joseph’s Day"),
    "maundy-thursday": t("Gründonnerstag", "Maundy Thursday"),
    "good-friday": t("Karfreitag", "Good Friday"),
    "easter-sunday": t("Ostersonntag", "Easter Sunday"),
    "easter-monday": t("Ostermontag", "Easter Monday"),
    "labour-day": t("Tag der Arbeit", "Labour Day"),
    ascension: t("Christi Himmelfahrt", "Ascension Day"),
    "whit-sunday": t("Pfingstsonntag", "Whit Sunday"),
    "whit-monday": t("Pfingstmontag", "Whit Monday"),
    "corpus-christi": t("Fronleichnam", "Corpus Christi"),
    assumption: t("Mariä Himmelfahrt", "Assumption Day"),
    "national-day": t("Nationalfeiertag", "National holiday"),
    reformation: t("Reformationstag", "Reformation Day"),
    "all-saints": t("Allerheiligen", "All Saints’ Day"),
    immaculate: t("Mariä Empfängnis", "Immaculate Conception"),
    "christmas-eve": t("Heiligabend", "Christmas Eve"),
    christmas: t("1. Weihnachtstag", "Christmas Day"),
    "second-christmas": t("2. Weihnachtstag", "Second day of Christmas"),
  } satisfies { [key in HolidayKey]: string };
  return Object.entries(shared).find(([key]) => key === name)?.[1] ?? name;
}
