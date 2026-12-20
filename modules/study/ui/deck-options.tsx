"use client";
// The deck options (#811, docs/specs/flashcards.md §6.6): learning and
// relearning steps, the maximum interval, burying siblings and leeches.
// Two uses, loaded when their dialog opens:
// - "Karten einrichten" (write access): the deck's options for everyone
//   (`defaults` missing; every field has a value).
// - "Meine Einstellungen": the person's own options – an empty field or
//   "Wie im Stapel" keeps the deck's (`defaults`: the deck's, shown as
//   placeholders).
// Steps are written as in Anki: "1m 10m 1h 1d" (minutes without a unit).
// Scheduling (#815): load balancing and easy days; reading aloud: the
// language of each side, what is read by itself, sound on cards.
import { useState } from "react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { localeTag } from "@/modules/i18n/i18n";
import { Select } from "@/modules/ui/ui/select";
import { isOneOf } from "@/modules/shared/is-one-of";
import { SPEAK_AUTO, formatSteps, parseSteps, type DeckOptions } from "@/modules/shared/study-schema";

// Languages offered for reading aloud (any BCP 47 tag is accepted by the API).
const SPEECH_LANGUAGES = ["de", "en", "fr", "es", "it", "pt", "nl", "pl", "sv", "da", "no", "fi", "cs", "tr", "ru", "uk", "el", "ar", "he", "ja", "ko", "zh", "la"];
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
// Tailwind (unit U4+): in "Karten einrichten" (.study-setup, the settings
// dialog's layout) the fields of a row as columns, and the legend only for
// screen readers, as the section has its own heading.
const ROW = "[.study-setup_&]:display-grid [.study-setup_&]:grid-cols-[repeat(auto-fit,minmax(11.25rem,1fr))] [.study-setup_&]:gap-3";
// Embedded in the setup's group (.sd-embed > .sd-block, app/settings-dialog.css),
// the frame goes and the legend reads like a row's label, as the group's rules
// won there by specificity.
const FRAME =
  "study-deck-options mx-0 my-3 min-w-0 rounded-[0.5625rem] border border-border px-3 py-2.5 [.sd-embed>.sd-block>&]:m-0 [.sd-embed>.sd-block>&]:rounded-none [.sd-embed>.sd-block>&]:p-0 [.sd-embed>.sd-block>&]:[border:0]";
const LEGEND =
  "px-1 py-0 font-semibold [.sd-embed>.sd-block>fieldset>&]:p-0 [.sd-embed>.sd-block>fieldset>&]:font-medium [.study-setup_&]:absolute [.study-setup_&]:h-px [.study-setup_&]:w-px [.study-setup_&]:overflow-hidden [.study-setup_&]:whitespace-nowrap [.study-setup_&]:[clip-path:inset(50%)]";

type Props = {
  value: Partial<DeckOptions>;
  onChange: (value: Partial<DeckOptions>, valid: boolean) => void;
  // The deck's options: the fields are the person's own overrides.
  defaults?: DeckOptions;
};

export default function DeckOptionsFields({ value, onChange, defaults }: Props) {
  const t = useT();
  const locale = useLocale();
  const own = !!defaults;
  // Initialise on opening or resetting the dialog, keeping text as typed between changes.
  const [steps, setSteps] = useState(() => ({
    learningSteps: formatSteps(value.learningSteps ?? []),
    relearningSteps: formatSteps(value.relearningSteps ?? []),
  }));
  const [bad, setBad] = useState({
    learningSteps: false,
    relearningSteps: false,
  });
  const change = (next: Partial<DeckOptions>, invalid = bad) => onChange(next, !invalid.learningSteps && !invalid.relearningSteps);
  const stepField = (key: "learningSteps" | "relearningSteps", label: string) => (
    <label>
      {label}
      <input
        type="text"
        inputMode="text"
        autoComplete="off"
        spellCheck={false}
        value={steps[key]}
        placeholder={own ? formatSteps(defaults![key]) || t("keine", "none") : "1m 10m"}
        aria-invalid={bad[key] || undefined}
        aria-describedby="study-steps-help"
        onChange={(e) => {
          const text = e.target.value;
          setSteps((s) => ({ ...s, [key]: text }));
          const parsed = parseSteps(text);
          const invalid = { ...bad, [key]: parsed === null };
          setBad(invalid);
          const next = { ...value };
          // Own options: empty is the deck's; the deck's: empty is no steps.
          if (parsed === null || (own && !text.trim())) delete next[key];
          else next[key] = parsed;
          change(next, invalid);
        }}
      />
    </label>
  );
  const number = (key: "maxInterval" | "leechThreshold", label: string, min: number, max: number) => (
    <label>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={value[key] ?? ""}
        placeholder={own ? String(defaults![key]) : undefined}
        onChange={(e) => {
          const next = { ...value };
          const n = Math.round(Number(e.target.value));
          if (!e.target.value.trim() || !Number.isFinite(n)) {
            if (own) delete next[key];
          } else next[key] = Math.min(max, Math.max(min, n));
          change(next);
        }}
      />
    </label>
  );
  const onOff = (on: boolean) => (on ? t("an", "on||switch") : t("aus", "off"));
  const toggle = (key: "buryNew" | "buryReviews" | "loadBalance" | "audioAutoplay", label: string) =>
    own ? (
      <label>
        {label}
        <Select
          aria-label={label}
          value={value[key] === undefined ? "" : value[key] ? "on" : "off"}
          onChange={(e) => {
            const next = { ...value };
            if (!e.target.value) delete next[key];
            else next[key] = e.target.value === "on";
            change(next);
          }}
        >
          <option value="">{t(`Wie im Stapel (${onOff(defaults![key])})`, `As in the deck (${onOff(defaults![key])})`)}</option>
          <option value="on">{t("An", "On")}</option>
          <option value="off">{t("Aus", "Off")}</option>
        </Select>
      </label>
    ) : (
      <label className="checkbox-label">
        <input type="checkbox" checked={value[key] ?? (key === "buryNew" || key === "buryReviews")} onChange={(e) => change({ ...value, [key]: e.target.checked })} />
        {label}
      </label>
    );
  const languageName = (code: string) => {
    try {
      return new Intl.DisplayNames([localeTag(locale)], { type: "language" }).of(code) || code;
    } catch {
      return code;
    }
  };
  const autoLanguage = t("Sprache der Oberfläche", "Interface language");
  const language = (key: "speakFront" | "speakBack", label: string) => {
    const current = value[key];
    const deckValue = defaults?.[key] ?? "";
    const known = current && !SPEECH_LANGUAGES.includes(current) ? [current, ...SPEECH_LANGUAGES] : SPEECH_LANGUAGES;
    return (
      <label>
        {label}
        <Select
          aria-label={label}
          value={current === undefined ? (own ? "deck" : "auto") : current || "auto"}
          onChange={(e) => {
            const next = { ...value };
            if (e.target.value === "deck") delete next[key];
            else next[key] = e.target.value === "auto" ? "" : e.target.value;
            change(next);
          }}
        >
          {own && <option value="deck">{t(`Wie im Stapel (${deckValue ? languageName(deckValue) : autoLanguage})`, `As in the deck (${deckValue ? languageName(deckValue) : autoLanguage})`)}</option>}
          <option value="auto">{autoLanguage}</option>
          {known.map((code) => (
            <option key={code} value={code}>
              {languageName(code)}
            </option>
          ))}
        </Select>
      </label>
    );
  };
  const autoNames = {
    off: t("Nichts", "Nothing"),
    front: t("Vorderseite", "Front"),
    back: t("Rückseite", "Back||card"),
    both: t("Beide Seiten", "Both sides"),
  } satisfies Record<DeckOptions["speakAuto"], string>;
  const weekdayName = (day: number) => new Intl.DateTimeFormat(localeTag(locale), { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, day)));
  const easyDays = value.easyDays ?? (own ? defaults!.easyDays : []);
  const actionNames = {
    tag: t("Nur markieren", "Tag only"),
    suspend: t("Markieren und aussetzen", "Tag and suspend"),
  };
  return (
    <fieldset className={FRAME}>
      <legend className={LEGEND}>{t("Lernschritte und Optionen", "Learning steps and options")}</legend>
      <div className={ROW}>
        {stepField("learningSteps", t("Lernschritte", "Learning steps"))}
        {stepField("relearningSteps", t("Wiederlernschritte", "Relearning steps"))}
        {number("maxInterval", t("Maximales Intervall (Tage)", "Maximum interval (days)"), 1, 36500)}
      </div>
      <p className="muted" id="study-steps-help">
        {t(
          "Schritte wie in Anki: 1m 10m 1h 1d (m Minuten, h Stunden, d Tage). Ein Schritt von einem Tag oder mehr schließt die Lernphase ab.",
          "Steps as in Anki: 1m 10m 1h 1d (m minutes, h hours, d days). A step of a day or more ends the learning phase.",
        )}
      </p>
      {(bad.learningSteps || bad.relearningSteps) && (
        <p className="study-error" role="alert">
          {t("Schritte bitte als Zahlen mit m, h oder d schreiben, höchstens 10 und je bis 7 Tage.", "Write steps as numbers with m, h or d – at most 10, each up to 7 days.")}
        </p>
      )}
      <div className={ROW}>
        {toggle("buryNew", t("Neue Geschwisterkarten zurückstellen", "Bury new siblings"))}
        {toggle("buryReviews", t("Geschwister-Wiederholungen zurückstellen", "Bury review siblings"))}
      </div>
      <div className={ROW}>
        {number("leechThreshold", t("Lernbremse ab … Mal vergessen (0 = aus)", "Leech after … lapses (0 = off)"), 0, 99)}
        <label>
          {t("Bei einer Lernbremse", "For a leech")}
          <Select
            aria-label={t("Bei einer Lernbremse", "For a leech")}
            value={value.leechAction ?? (own ? "" : "tag")}
            onChange={(e) => {
              const next = { ...value };
              if (!e.target.value) delete next.leechAction;
              else if (e.target.value === "tag" || e.target.value === "suspend") next.leechAction = e.target.value;
              change(next);
            }}
          >
            {own && <option value="">{t(`Wie im Stapel (${actionNames[defaults!.leechAction]})`, `As in the deck (${actionNames[defaults!.leechAction]})`)}</option>}
            <option value="tag">{actionNames.tag}</option>
            <option value="suspend">{actionNames.suspend}</option>
          </Select>
        </label>
      </div>
      <p className="muted">
        {t(
          "Eine Lernbremse ist eine Karte, die du immer wieder vergisst: Sie wird in der Kartenliste markiert, damit du sie umformulieren oder aufteilen kannst. Nur dein Lernstand – der Eintrag bleibt, wie er ist.",
          "A leech is a card you keep forgetting: it is marked in the card list so you can rephrase or split it. Only your learning state – the record stays as it is.",
        )}
      </p>
      <div className={ROW}>{toggle("loadBalance", t("Wiederholungen gleichmäßig verteilen", "Balance the review load"))}</div>
      <fieldset className="mx-0 mt-2.5 mb-0 min-w-0 p-0 [border:0]">
        <legend className="p-0 font-medium">{t("Leichte Tage", "Easy days")}</legend>
        <div className="mx-0 my-1.5 flex flex-wrap gap-x-3.5 gap-y-1">
          {WEEKDAYS.map((day) => (
            <label key={day} className="checkbox-label">
              <input
                type="checkbox"
                checked={easyDays.includes(day)}
                onChange={(e) => {
                  const days = e.target.checked ? [...easyDays, day] : easyDays.filter((d) => d !== day);
                  change({ ...value, easyDays: [...new Set(days)].sort((a, b) => a - b) });
                }}
              />
              {weekdayName(day)}
            </label>
          ))}
        </div>
        {own && value.easyDays !== undefined && (
          <button
            type="button"
            className="button compact"
            onClick={() => {
              const next = { ...value };
              delete next.easyDays;
              change(next);
            }}
          >
            {t("Wie im Stapel", "As in the deck")}
          </button>
        )}
      </fieldset>
      <p className="muted">
        {t(
          "Neue Fälligkeiten rücken um ein paar Tage zu Tagen mit weniger Wiederholungen; an leichten Tagen wird weniger fällig. Dein Gedächtnismodell bleibt dasselbe.",
          "New due dates move by a few days towards days with fewer reviews; fewer cards fall due on easy days. Your memory model stays the same.",
        )}
      </p>
      <div className={ROW}>
        {language("speakFront", t("Vorlesen: Sprache der Vorderseite", "Read aloud: front language"))}
        {language("speakBack", t("Vorlesen: Sprache der Rückseite", "Read aloud: back language"))}
        <label>
          {t("Von selbst vorlesen", "Read aloud automatically")}
          <Select
            aria-label={t("Von selbst vorlesen", "Read aloud automatically")}
            value={value.speakAuto ?? (own ? "" : "off")}
            onChange={(e) => {
              const next = { ...value };
              if (!e.target.value) delete next.speakAuto;
              else if (isOneOf(SPEAK_AUTO, e.target.value)) next.speakAuto = e.target.value;
              change(next);
            }}
          >
            {own && <option value="">{t(`Wie im Stapel (${autoNames[defaults!.speakAuto]})`, `As in the deck (${autoNames[defaults!.speakAuto]})`)}</option>}
            {SPEAK_AUTO.map((v) => (
              <option key={v} value={v}>
                {autoNames[v]}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <div className={ROW}>{toggle("audioAutoplay", t("Ton auf Karten von selbst abspielen", "Play sound on cards automatically"))}</div>
    </fieldset>
  );
}
