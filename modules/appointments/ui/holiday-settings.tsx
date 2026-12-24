"use client";
// Public holidays of an appointment type (#1667): the country and region
// whose days are blocked, and which of the coming ones are open after all.
import { useId } from "react";
import type { TypeConfig } from "@/modules/appointments/config";
import { COUNTRY_CODES, holidaysBetween, regionsOf } from "@/modules/appointments/holidays";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { displayWeekdayDate } from "@/modules/shared/display-date";
import { deviceToday } from "@/modules/ui/ui/date-picker";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SettingsBlock, SettingsGroup, SettingsRow } from "@/modules/settings-kit/ui/settings-dialog";
import { holidayName } from "./labels";
import { TICK } from "./styles";

const dayText = (date: string) => displayWeekdayDate(Date.parse(`${date}T12:00:00Z`), LOCALE_TAG, "short", "UTC");
export function HolidaySettings({ config, set }: { config: TypeConfig; set: (patch: Partial<TypeConfig>) => void }) {
  const t = useT();
  const id = useId();
  const value = config.holidays;
  const names = new Intl.DisplayNames([LOCALE_TAG], { type: "region" });
  const countries = COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, LOCALE_TAG));
  const regions = value ? Object.entries(regionsOf(value.country)).sort((a, b) => a[1].localeCompare(b[1])) : [];
  const today = deviceToday();
  const coming = value ? holidaysBetween(value, today, `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`) : [];
  return (
    <SettingsGroup title={t("Feiertage", "Public holidays")}>
      <SettingsRow label={t("Land", "Country")} htmlFor={`${id}-country`} hint={t("An Feiertagen kann dann niemand buchen.", "Nobody can book on public holidays then.")}>
        <Select id={`${id}-country`} value={value?.country ?? ""} onChange={(e) => set({ holidays: e.target.value ? { country: e.target.value, region: null, open: [] } : null })}>
          <option value="">{t("Feiertage nicht beachten", "Ignore public holidays")}</option>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </Select>
      </SettingsRow>
      {value && regions.length > 0 && (
        <SettingsRow label={t("Region", "Region")} htmlFor={`${id}-region`}>
          <Select id={`${id}-region`} value={value.region ?? ""} onChange={(e) => set({ holidays: { ...value, region: e.target.value || null } })}>
            <option value="">{t("Nur was überall gilt", "Only what holds everywhere")}</option>
            {regions.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </Select>
        </SettingsRow>
      )}
      {value && (
        <SettingsBlock>
          <small>{t("Ohne Haken ist der Tag wieder offen, mit den Zeiten der Woche.", "Without a tick the day is open again, with the times of the week.")}</small>
          <ul className="m-0 list-none p-0" aria-label={t("Feiertage", "Public holidays")}>
            {coming.map((h) => (
              <li key={h.date}>
                <label className={TICK}>
                  <input type="checkbox" checked={!value.open.includes(h.date)} onChange={(e) => set({ holidays: { ...value, open: e.target.checked ? value.open.filter((d) => d !== h.date) : [...value.open.filter((d) => d >= today), h.date] } })} />
                  <span className="min-w-0">
                    {holidayName(h.name, t)} <small className="text-muted-foreground">{dayText(h.date)}</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </SettingsBlock>
      )}
    </SettingsGroup>
  );
}
