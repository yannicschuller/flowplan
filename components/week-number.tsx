// The week numbers of the small month tables (#1904, lib/week-numbers-pref.ts):
// the head of their column and the number before a row. Real row headers,
// outside of the days' keyboard: they never take the focus.
import { useT } from "./i18n";
import { weekNumber, type WeekFirstDay } from "@/lib/calendar-week";

export function WeekNumberHead({ className }: { className: string }) {
  const t = useT();
  return (
    <th scope="col" className={className} abbr={t("Kalenderwoche", "Calendar week")} title={t("Kalenderwoche", "Calendar week")}>
      {t("KW", "W||calendar week")}
    </th>
  );
}
// `day`: any day of the week.
export function WeekNumberCell({ day, first, className }: { day: string; first: WeekFirstDay; className: string }) {
  const t = useT();
  const { week } = weekNumber(day, first);
  return (
    <th scope="row" className={className} aria-label={t(`KW ${week}`, `Week ${week}`)}>
      {week}
    </th>
  );
}
