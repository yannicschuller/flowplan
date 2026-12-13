"use client";
// Settings → Darstellung & Sprache → Editor → "Aufgaben verschieben" (#1031,
// modules/shared/postpone-options.ts): which options "Verschieben nach …" in My tasks
// offers, each with a switch and its time, hours, days or weekday. Saved at
// once for the person (all devices); "Standard" goes back to the defaults.
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { CONTROL, SaveState, Switch } from "@/modules/ui/ui/form-primitives";
import { useSettingsSave, useUserSettings } from "../user-context";
import { formatTimeOfDay } from "@/modules/ui/clock";
import { useClockVersion } from "@/modules/ui/use-clock";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import {
  LATER_THIS_WEEK_DAYS,
  LATER_TODAY_HOURS,
  WEEKEND_DAYS,
  isDefaultPostponeOptions,
  postponeName,
  withPostponeOption,
  type PostponeOption,
} from "@/modules/shared/postpone-options";
import { postponeOptions, setPostponeOptionsLocal, usePostponeOptions } from "@/modules/tasks/postpone-options-client";

// Every half hour, and the chosen time when it is in between.
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const timesWith = (time: string) => (HALF_HOURS.includes(time) ? HALF_HOURS : [...HALF_HOURS, time].sort());
// 2024-01-01 was a Monday: ISO weekday n is 2024-01-0n.
const weekdayName = (day: number) => new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2024, 0, day));

export function PostponeSettings() {
  const t = useT();
  const { mutate } = useUserSettings();
  const options = usePostponeOptions();
  useClockVersion();
  const [status, run] = useSettingsSave();
  const save = (next: PostponeOption[] | null) => {
    const before = postponeOptions();
    setPostponeOptionsLocal(next);
    run(async () => {
      try {
        await mutate({ action: "profile.postponeOptions", postponeOptions: next });
      } catch (e) {
        setPostponeOptionsLocal(before);
        throw e;
      }
    });
  };
  const change = (option: PostponeOption) => save(withPostponeOption(options, option));
  const timeLabel = (time: string) => {
    const [h, m] = time.split(":").map(Number);
    return formatTimeOfDay(new Date(2026, 0, 1, h, m), LOCALE_TAG);
  };
  const timeSelect = (option: Extract<PostponeOption, { time: string }>) => (
    <Select className={CONTROL.sm} aria-label={t(`${postponeName(option.kind, t)}: Uhrzeit`, `${postponeName(option.kind, t)}: time`)} value={option.time} onChange={(e) => change({ ...option, time: e.target.value })}>
      {timesWith(option.time).map((time) => (
        <option key={time} value={time}>
          {timeLabel(time)}
        </option>
      ))}
    </Select>
  );
  const describe = (option: PostponeOption) => {
    switch (option.kind) {
      case "laterToday":
        return t("In ein paar Stunden, auf die Viertelstunde aufgerundet – solange es noch heute ist.", "In a few hours, rounded up to the quarter hour – as long as it is still today.");
      case "thisEvening":
        return t("Heute zur gewählten Uhrzeit – bis sie vorbei ist.", "Today at the chosen time – until it has passed.");
      case "tomorrow":
        return t("Morgen; die Uhrzeit gilt für Aufgaben, die schon eine haben.", "Tomorrow; the time applies to tasks that already have one.");
      case "tomorrowEvening":
        return t("Morgen zur gewählten Uhrzeit.", "Tomorrow at the chosen time.");
      case "laterThisWeek":
        return t("In ein paar Tagen – solange es noch diese Woche ist (bis Sonntag).", "In a few days – as long as it is still this week (until Sunday).");
      case "weekend":
        return t("Der nächste Samstag oder Sonntag.", "The next Saturday or Sunday.");
      case "nextWeek":
        return t("Ein Wochentag der nächsten Woche.", "A weekday of next week.");
      case "inAWeek":
        return t("Heute in sieben Tagen; die Aufgabe behält ihre Uhrzeit.", "Seven days from today; the task keeps its time.");
    }
  };
  const controls = (option: PostponeOption) => {
    switch (option.kind) {
      case "laterToday":
        return (
          <Select className={CONTROL.sm} aria-label={t("Später heute: Stunden", "Later today: hours")} value={String(option.hours)} onChange={(e) => {
            const hours = LATER_TODAY_HOURS.find((n) => n === Number(e.target.value));
            if (hours !== undefined) change({ ...option, hours });
          }}>
            {LATER_TODAY_HOURS.map((n) => (
              <option key={n} value={String(n)}>
                {t(`in ${n} Std.`, `in ${n} h`)}
              </option>
            ))}
          </Select>
        );
      case "thisEvening":
      case "tomorrow":
      case "tomorrowEvening":
        return timeSelect(option);
      case "laterThisWeek":
        return (
          <>
            <Select className={CONTROL.sm} aria-label={t("Später diese Woche: Tage", "Later this week: days")} value={String(option.days)} onChange={(e) => {
            const days = LATER_THIS_WEEK_DAYS.find((n) => n === Number(e.target.value));
            if (days !== undefined) change({ ...option, days });
          }}>
              {LATER_THIS_WEEK_DAYS.map((n) => (
                <option key={n} value={String(n)}>
                  {t(`in ${n} Tagen`, `in ${n} days`)}
                </option>
              ))}
            </Select>
            {timeSelect(option)}
          </>
        );
      case "weekend":
        return (
          <>
            <Select className={CONTROL.sm} aria-label={t("Wochenende: Tag", "Weekend: day")} value={String(option.day)} onChange={(e) => change({ ...option, day: Number(e.target.value) === 7 ? 7 : 6 })}>
              {WEEKEND_DAYS.map((day) => (
                <option key={day} value={String(day)}>
                  {weekdayName(day)}
                </option>
              ))}
            </Select>
            {timeSelect(option)}
          </>
        );
      case "nextWeek":
        return (
          <>
            <Select className={CONTROL.sm} aria-label={t("Nächste Woche: Wochentag", "Next week: weekday")} value={String(option.day)} onChange={(e) => change({ ...option, day: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                <option key={day} value={String(day)}>
                  {weekdayName(day)}
                </option>
              ))}
            </Select>
            {timeSelect(option)}
          </>
        );
      case "inAWeek":
        return null;
    }
  };
  return (
    <SettingGroup
      id="postpone-options"
      title={t("Aufgaben verschieben", "Postponing tasks")}
      description={t(
        "Was „Verschieben nach …“ in Meine Aufgaben anbietet – neben „Heute“, „Datum wählen …“ und „Kein Datum“. Aufgaben in Dokumenten haben nur ein Datum; bei Einträgen mit Uhrzeit setzen „Später heute“, „Heute Abend“ und „Morgen Abend“ immer ihre Uhrzeit, die anderen nur, wenn der Eintrag schon eine hat – ganztägige bleiben ganztägig. Was schon vorbei wäre, wird ausgeblendet. Gilt auf allen Geräten.",
        "What “Move to …” in My tasks offers – besides “Today”, “Pick a date …” and “No date”. Tasks in documents have a date only; for records with times “Later today”, “This evening” and “Tomorrow evening” always set their time, the others only when the record already has one – all-day ones stay all-day. Options that would already be past are hidden. Applies on all devices.",
      )}
      actions={
        <>
          <SaveState status={status} />
          {!isDefaultPostponeOptions(options) && (
            <button type="button" className="button compact" onClick={() => save(null)}>
              {t("Standard", "Default")}
            </button>
          )}
        </>
      }
    >
      {options.map((option) => (
        <SettingRow key={option.kind} label={postponeName(option.kind, t)} description={describe(option)}>
          <span className="postpone-setting-controls inline-flex flex-wrap items-center justify-end gap-fixed-8">
            {controls(option)}
            <Switch checked={option.on} label={postponeName(option.kind, t)} onChange={(on) => change({ ...option, on })} />
          </span>
        </SettingRow>
      ))}
    </SettingGroup>
  );
}
