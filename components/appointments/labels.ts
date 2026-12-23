// Words of the booking pages and their settings (#1655). Client-safe.
import type { PlaceKind } from "@/lib/appointments/shared";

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
