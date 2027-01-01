"use client";
// What comes after an appointment type's booking (#1667): the thank-you on
// the page or an address to go on to, and the e-mails once it is over.
import { useId } from "react";
import type { TypeConfig } from "@/lib/appointments/config";
import { APPOINTMENT_LIMITS, NO_SHOW_UNDO_MINUTES } from "@/lib/appointments/shared";
import { useT } from "../i18n";
import { Select } from "../select";
import { ChoiceCards, SettingsBlock, SettingsGroup, SettingsRow, SettingsSection, SettingsToggle } from "../settings-dialog";
import { durationLabel } from "./labels";

const LATER = [0, 60, 180, 1440, 2 * 1440, 7 * 1440];
export function AfterTab({ config, set }: { config: TypeConfig; set: (patch: Partial<TypeConfig>) => void }) {
  const t = useT();
  const id = useId();
  const { after, thanksMail, noShowMail } = config;
  const links = t("Links: die Adresse selbst oder [Text](https://…).", "Links: the address itself or [text](https://…).");
  const later = (m: number) => (!m ? t("Gleich danach", "Right after") : m === 1440 ? t("1 Tag danach", "1 day after") : m % 1440 === 0 ? t(`${m / 1440} Tage danach`, `${m / 1440} days after`) : t(`${durationLabel(m, t)} danach`, `${durationLabel(m, t)} after`));
  const text = (key: string, label: string, hint: string, value: string, onChange: (text: string) => void) => (
    <SettingsRow label={label} hint={hint} htmlFor={`${id}-${key}`} wide>
      <textarea id={`${id}-${key}`} rows={4} maxLength={APPOINTMENT_LIMITS.ownText} value={value} onChange={(e) => onChange(e.target.value)} />
    </SettingsRow>
  );
  return (
    <SettingsSection title={t("Danach", "Afterwards||appointment")}>
      <SettingsGroup title={t("Wenn der Termin fest ist", "Once the appointment is firm")}>
        <SettingsBlock>
          <ChoiceCards
            name={`${id}-after`}
            label={t("Wenn der Termin fest ist", "Once the appointment is firm")}
            compact
            value={after.kind}
            options={[
              // A non-breaking hyphen: no line ends with "e-".
              { value: "none", title: t("Nur die Bestätigung", "Only the confirmation"), hint: t("Mit Zeit und Hinweis auf die E‑Mail.", "With the time and a note about the e‑mail.") },
              { value: "text", title: t("Eigener Text", "Your own text"), hint: t("Steht darunter, auch mit Links.", "Below it, with links if you like.") },
              { value: "redirect", title: t("Eigene Seite", "Your own page"), hint: t("Danach geht es dorthin weiter.", "Visitors go on there.") },
            ]}
            onPick={(kind) => set({ after: { ...after, kind } })}
          />
        </SettingsBlock>
        {after.kind === "text" && text("text", t("Dein Text", "Your text"), links, after.text, (value) => set({ after: { ...after, text: value } }))}
        {after.kind === "redirect" && (
          <SettingsRow label={t("Adresse", "Address")} hint={t("Name, E-Mail-Adresse und Zeit gibt Flowplan nicht weiter.", "Flowplan doesn't pass on the name, e-mail address or time.")} htmlFor={`${id}-url`} wide>
            <input id={`${id}-url`} type="url" maxLength={2000} autoComplete="off" placeholder="https://" value={after.url} onChange={(e) => set({ after: { ...after, url: e.target.value } })} />
          </SettingsRow>
        )}
      </SettingsGroup>
      <SettingsGroup title={t("E-Mail nach dem Termin", "E-mail after the appointment")}>
        <SettingsToggle label={t("Danke sagen", "Say thank you")} hint={t("Gilt für neue Buchungen.", "Applies to new bookings.")} checked={thanksMail.on} onChange={(on) => set({ thanksMail: { ...thanksMail, on } })} />
        {thanksMail.on && (
          <>
            <SettingsRow label={t("Wann", "When")} htmlFor={`${id}-later`}>
              <Select id={`${id}-later`} value={String(thanksMail.minutes)} onChange={(e) => set({ thanksMail: { ...thanksMail, minutes: Number(e.target.value) } })}>
                {[...new Set([...LATER, thanksMail.minutes])]
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <option key={m} value={m}>
                      {later(m)}
                    </option>
                  ))}
              </Select>
            </SettingsRow>
            {text("thanks", t("Dein Dankestext", "Your thank-you text"), links, thanksMail.text, (value) => set({ thanksMail: { ...thanksMail, text: value } }))}
          </>
        )}
        <SettingsToggle
          label={t("Wer nicht erschienen ist", "Who did not show up")}
          hint={t(`Geht ${NO_SHOW_UNDO_MINUTES} Minuten nach dem Markieren raus, mit einem Link zum neuen Buchen.`, `Goes out ${NO_SHOW_UNDO_MINUTES} minutes after you mark it, with a link to book again.`)}
          checked={noShowMail.on}
          onChange={(on) => set({ noShowMail: { ...noShowMail, on } })}
        />
        {noShowMail.on && text("no-show", t("Dein Text dazu", "Your text for it"), links, noShowMail.text, (value) => set({ noShowMail: { ...noShowMail, text: value } }))}
      </SettingsGroup>
    </SettingsSection>
  );
}
