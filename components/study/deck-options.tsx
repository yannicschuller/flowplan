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
import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { Select } from "../select";
import { formatSteps, parseSteps, type DeckOptions } from "@/lib/study-schema";

type Props = {
  value: Partial<DeckOptions>;
  onChange: (value: Partial<DeckOptions>, valid: boolean) => void;
  // The deck's options: the fields are the person's own overrides.
  defaults?: DeckOptions;
};

export default function DeckOptionsFields({ value, onChange, defaults }: Props) {
  const t = useT();
  const own = !!defaults;
  const [steps, setSteps] = useState({
    learningSteps: "",
    relearningSteps: "",
  });
  const [bad, setBad] = useState({
    learningSteps: false,
    relearningSteps: false,
  });
  const learningKey = JSON.stringify(value.learningSteps ?? null),
    relearningKey = JSON.stringify(value.relearningSteps ?? null);
  // The texts follow the value from outside (a dialog opened again), not
  // while they are typed.
  useEffect(() => {
    setSteps((s) => {
      const sync = (key: "learningSteps" | "relearningSteps", wanted: string) => {
        const typed = parseSteps(s[key]);
        const same = JSON.stringify(typed && (typed.length || !own) ? typed : null) === wanted;
        return same ? s[key] : value[key] ? formatSteps(value[key]!) : "";
      };
      return {
        learningSteps: sync("learningSteps", learningKey),
        relearningSteps: sync("relearningSteps", relearningKey),
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [learningKey, relearningKey]);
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
  const onOff = (on: boolean) => (on ? t("an", "on") : t("aus", "off"));
  const toggle = (key: "buryNew" | "buryReviews", label: string) =>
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
        <input type="checkbox" checked={value[key] ?? true} onChange={(e) => change({ ...value, [key]: e.target.checked })} />
        {label}
      </label>
    );
  const actionNames = {
    tag: t("Nur markieren", "Tag only"),
    suspend: t("Markieren und aussetzen", "Tag and suspend"),
  };
  return (
    <fieldset className="study-deck-options">
      <legend>{t("Lernschritte und Optionen", "Learning steps and options")}</legend>
      <div className="form-row">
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
      <div className="form-row">
        {toggle("buryNew", t("Neue Geschwisterkarten zurückstellen", "Bury new siblings"))}
        {toggle("buryReviews", t("Geschwister-Wiederholungen zurückstellen", "Bury review siblings"))}
      </div>
      <div className="form-row">
        {number("leechThreshold", t("Lernbremse ab … Mal vergessen (0 = aus)", "Leech after … lapses (0 = off)"), 0, 99)}
        <label>
          {t("Bei einer Lernbremse", "For a leech")}
          <Select
            aria-label={t("Bei einer Lernbremse", "For a leech")}
            value={value.leechAction ?? (own ? "" : "tag")}
            onChange={(e) => {
              const next = { ...value };
              if (!e.target.value) delete next.leechAction;
              else next.leechAction = e.target.value as DeckOptions["leechAction"];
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
    </fieldset>
  );
}
