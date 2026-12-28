"use client";
import { isOneOf } from "@/modules/shared/is-one-of";
import { At, CalendarBlank, CaretCircleDown, CheckSquare, Clock, Gauge, GridFour, Hash, Link as LinkIcon, ListNumbers, Paperclip, Phone, Plus, RadioButton, SlidersHorizontal, Star, TextAlignLeft, TextT, ThumbsUp, Trash, DotsThreeOutline } from "@phosphor-icons/react";
import { translate } from "@/modules/i18n/i18n";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { surveyTypes, choiceTypes, fieldForQuestionType, newQuestion, range, storageType, type Condition, type SurveyQuestion, type SurveyType } from "@/modules/database-model/survey";
import { cn } from "@/modules/ui/cn";
import { Select } from "@/modules/ui/ui/select";
import { fieldTarget, FormConditionEditor, type ConditionTarget } from "./form-logic-editor";
import { FormTextInput } from "./form-text-input";
import { BOX, BOX_LEGEND, ROW, TEXT_LABEL } from "./survey-parts";

const OPTION = "flex gap-1.5 [&_input]:min-w-0 [&_input]:flex-1";

export type Texts = Record<string, { title: string; options?: string[] }>;

export const typeInfo = {
  short: { icon: TextT, de: "Kurze Antwort", en: "Short answer" },
  long: { icon: TextAlignLeft, de: "Langer Text", en: "Long text" },
  single: { icon: RadioButton, de: "Einfachauswahl", en: "Single choice" },
  multiple: { icon: CheckSquare, de: "Mehrfachauswahl", en: "Multiple choice||several" },
  dropdown: { icon: CaretCircleDown, de: "Dropdown", en: "Dropdown" },
  yesno: { icon: ThumbsUp, de: "Ja / Nein", en: "Yes / no" },
  rating: { icon: Star, de: "Sterne", en: "Star rating" },
  nps: { icon: Gauge, de: "Weiterempfehlung (NPS)", en: "Net Promoter Score" },
  scale: { icon: DotsThreeOutline, de: "Skala", en: "Scale||survey" },
  slider: { icon: SlidersHorizontal, de: "Schieberegler", en: "Slider" },
  number: { icon: Hash, de: "Zahl", en: "Number" },
  email: { icon: At, de: "E-Mail", en: "E-mail" },
  phone: { icon: Phone, de: "Telefon", en: "Phone" },
  url: { icon: LinkIcon, de: "Website", en: "Website" },
  date: { icon: CalendarBlank, de: "Datum", en: "Date" },
  time: { icon: Clock, de: "Uhrzeit", en: "Time" },
  file: { icon: Paperclip, de: "Datei-Upload", en: "File upload" },
  matrix: { icon: GridFour, de: "Matrix (Likert)", en: "Matrix (Likert)" },
  ranking: { icon: ListNumbers, de: "Rangfolge", en: "Ranking" },
} satisfies Record<SurveyType, { icon: typeof TextT; de: string; en: string }>;

export function QuestionEditor({
  q,
  text,
  before,
  texts,
  disabled,
  onChange,
  onText,
}: {
  q: SurveyQuestion;
  text: { title: string; options?: string[] };
  before: SurveyQuestion[];
  texts: Texts;
  disabled: boolean;
  onChange: (patch: Partial<SurveyQuestion>) => void;
  onText: (patch: Partial<{ title: string; options: string[] }>) => void;
}) {
  const t = useT();
  const de = useLocale();
  const options = text.options || [];
  const num = (v: string) => (v === "" ? undefined : Number(v));
  return (
    <div className="display-grid gap-3 [&_label.question-title]:gap-0 [&_label.question-title]:text-[0rem]">
      <label className="question-title">
        {t("Frage", "Question")}
        <textarea
          className="min-h-0 resize-none rounded-none border-b border-current border-b-border [border-style:none_none_solid] bg-transparent bg-position-[0_0] px-0 pt-1 pb-2 font-display text-[1.625rem] leading-[1.2] shadow-off field-sizing-content focus:border-b-primary focus:[outline:none]"
          rows={1}
          aria-label={t("Frage", "Question")}
          placeholder={t("Wie lautet die Frage?", "What is the question?")}
          value={text.title}
          disabled={disabled}
          maxLength={300}
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          onChange={(e) => onText({ title: e.target.value.replace(/\s*\n\s*/g, " ") })}
        />
      </label>
      <div className={cn("field-group", TEXT_LABEL)}>
        <span>{t("Hinweis (optional)", "Hint (optional)")}</span>
        <FormTextInput
          key={q.id}
          label={t("Hinweis (optional)", "Hint (optional)")}
          placeholder={t("Erklärt die Frage, falls nötig", "Explains the question if needed")}
          value={q.description}
          disabled={disabled}
          maxLength={1000}
          onChange={(description) => onChange({ description })}
        />
      </div>
      <div className={ROW}>
        <label>
          {t("Fragetyp", "Question type")}
          <Select
            value={q.type}
            disabled={disabled}
            onChange={(e) => {
              const type = e.target.value;
              if (!isOneOf(surveyTypes, type)) return;
              const fresh = newQuestion(type, de);
              onChange({ ...fresh.question, id: q.id, field: fieldForQuestionType(q, type), title: q.title, description: q.description, required: q.required, showIf: q.showIf });
              if (fresh.options && !(choiceTypes.has(q.type) && choiceTypes.has(type))) onText({ options: fresh.options });
            }}
          >
            {Object.entries(typeInfo).map(([type, info]) => (
              <option key={type} value={type}>
                {translate(de)(info.de, info.en)}
              </option>
            ))}
          </Select>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" disabled={disabled} checked={q.required} onChange={(e) => onChange({ required: e.target.checked })} />
          {t("Pflichtfrage", "Required")}
        </label>
      </div>
      {choiceTypes.has(q.type) && (
        <fieldset className={BOX}>
          <legend className={BOX_LEGEND}>{t("Antworten", "Answers")}</legend>
          {options.map((o, i) => (
            <div key={i} className={OPTION}>
              <input
                aria-label={t(`Antwort ${i + 1}`, `Answer ${i + 1}`)}
                value={o}
                disabled={disabled}
                maxLength={100}
                onChange={(e) => onText({ options: options.map((x, j) => (j === i ? e.target.value : x)) })}
                onPaste={(e) => {
                  const lines = e.clipboardData.getData("text").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
                  if (lines.length < 2) return;
                  e.preventDefault();
                  onText({ options: [...options.slice(0, i), ...lines, ...options.slice(i + 1)].slice(0, 60) });
                }}
              />
              <button type="button" className="icon-button" aria-label={t(`Antwort ${i + 1} entfernen`, `Remove answer ${i + 1}`)} disabled={disabled || options.length <= 1} onClick={() => onText({ options: options.filter((_, j) => j !== i) })}>
                <Trash />
              </button>
            </div>
          ))}
          <button type="button" className="text-button" disabled={disabled || options.length >= 60} onClick={() => onText({ options: [...options, t(`Option ${options.length + 1}`, `Option ${options.length + 1}`)] })}>
            <Plus /> {t("Antwort hinzufügen", "Add answer")}
          </button>
          <small className="muted">{t("Tipp: mehrere Zeilen einfügen erstellt mehrere Antworten.", "Tip: pasting several lines adds several answers.")}</small>
          <div className={ROW}>
            {q.type !== "ranking" && (
              <label className="checkbox-label">
                <input type="checkbox" disabled={disabled} checked={q.other} onChange={(e) => onChange({ other: e.target.checked })} />
                {t("„Andere“ mit Textfeld", "“Other” with a text field")}
              </label>
            )}
            <label className="checkbox-label">
              <input type="checkbox" disabled={disabled} checked={q.randomize} onChange={(e) => onChange({ randomize: e.target.checked })} />
              {t("Reihenfolge zufällig", "Random order")}
            </label>
          </div>
          {q.type === "multiple" && (
            <div className={ROW}>
              <label>
                {t("Mindestens", "At least")}
                <input type="number" min={0} disabled={disabled} value={q.minChoices ?? ""} onChange={(e) => onChange({ minChoices: num(e.target.value) })} />
              </label>
              <label>
                {t("Höchstens", "At most")}
                <input type="number" min={1} disabled={disabled} value={q.maxChoices ?? ""} onChange={(e) => onChange({ maxChoices: num(e.target.value) })} />
              </label>
            </div>
          )}
        </fieldset>
      )}
      {q.type === "yesno" && (
        <div className={ROW}>
          {options.map((o, i) => (
            <label key={i}>
              {i === 0 ? t("Ja-Antwort", "Yes answer") : t("Nein-Antwort", "No answer")}
              <input value={o} disabled={disabled} maxLength={100} onChange={(e) => onText({ options: options.map((x, j) => (j === i ? e.target.value : x)) })} />
            </label>
          ))}
        </div>
      )}
      {q.type === "rating" && (
        <label>
          {t("Anzahl Sterne", "Number of stars")}
          <Select value={String(q.max ?? 5)} disabled={disabled} onChange={(e) => onChange({ max: Number(e.target.value) })}>
            {[3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </label>
      )}
      {(q.type === "scale" || q.type === "slider" || q.type === "number") && (
        <div className={ROW}>
          <label>
            {t("Von", "From||range")}
            <input type="number" disabled={disabled} value={q.min ?? ""} onChange={(e) => onChange({ min: num(e.target.value) })} />
          </label>
          <label>
            {t("Bis", "To||range")}
            <input type="number" disabled={disabled} value={q.max ?? ""} onChange={(e) => onChange({ max: num(e.target.value) })} />
          </label>
          {q.type === "slider" && (
            <label>
              {t("Schritt", "Step")}
              <input type="number" min={0.01} disabled={disabled} value={q.step ?? ""} onChange={(e) => onChange({ step: num(e.target.value) })} />
            </label>
          )}
        </div>
      )}
      {scaleReversed(q) && <p className="error">{t("„Bis“ muss größer sein als „Von“.", "“To” must be larger than “From”.")}</p>}
      {["scale", "slider", "nps"].includes(q.type) && (
        <div className={ROW}>
          <label>
            {t("Beschriftung links", "Left label")}
            <input value={q.minLabel} disabled={disabled} maxLength={80} onChange={(e) => onChange({ minLabel: e.target.value })} />
          </label>
          <label>
            {t("Beschriftung rechts", "Right label")}
            <input value={q.maxLabel} disabled={disabled} maxLength={80} onChange={(e) => onChange({ maxLabel: e.target.value })} />
          </label>
        </div>
      )}
      {["short", "long", "email", "phone", "url", "number"].includes(q.type) && (
        <label>
          {t("Platzhalter (optional)", "Placeholder (optional)")}
          <input value={q.placeholder} disabled={disabled} maxLength={200} onChange={(e) => onChange({ placeholder: e.target.value })} />
        </label>
      )}
      {q.type === "matrix" && (
        <div className="display-grid grid-cols-[repeat(auto-fit,minmax(13.75rem,1fr))] gap-2.5">
          <fieldset className={BOX}>
            <legend className={BOX_LEGEND}>{t("Zeilen (Aussagen)", "Rows (statements)")}</legend>
            {q.rows.map((r, i) => (
              <div key={r.field} className={OPTION}>
                <input aria-label={t(`Zeile ${i + 1}`, `Row ${i + 1}`)} value={r.label} disabled={disabled} maxLength={300} onChange={(e) => onChange({ rows: q.rows.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                <button type="button" className="icon-button" aria-label={t(`Zeile ${i + 1} entfernen`, `Remove row ${i + 1}`)} disabled={disabled || q.rows.length <= 1} onClick={() => onChange({ rows: q.rows.filter((_, j) => j !== i) })}>
                  <Trash />
                </button>
              </div>
            ))}
            <button type="button" className="text-button" disabled={disabled || q.rows.length >= 30} onClick={() => onChange({ rows: [...q.rows, { field: `new:${q.id}-${Math.random().toString(36).slice(2, 7)}`, label: t(`Aussage ${q.rows.length + 1}`, `Statement ${q.rows.length + 1}`) }] })}>
              <Plus /> {t("Zeile", "Row")}
            </button>
          </fieldset>
          <fieldset className={BOX}>
            <legend className={BOX_LEGEND}>{t("Spalten (Antworten)", "Columns (answers)")}</legend>
            {q.columns.map((c, i) => (
              <div key={i} className={OPTION}>
                <input aria-label={t(`Spalte ${i + 1}`, `Column ${i + 1}`)} value={c} disabled={disabled} maxLength={100} onChange={(e) => onChange({ columns: q.columns.map((x, j) => (j === i ? e.target.value : x)) })} />
                <button type="button" className="icon-button" aria-label={t(`Spalte ${i + 1} entfernen`, `Remove column ${i + 1}`)} disabled={disabled || q.columns.length <= 2} onClick={() => onChange({ columns: q.columns.filter((_, j) => j !== i) })}>
                  <Trash />
                </button>
              </div>
            ))}
            <button type="button" className="text-button" disabled={disabled || q.columns.length >= 12} onClick={() => onChange({ columns: [...q.columns, t(`Antwort ${q.columns.length + 1}`, `Answer ${q.columns.length + 1}`)] })}>
              <Plus /> {t("Spalte", "Column")}
            </button>
          </fieldset>
        </div>
      )}
      <ConditionEditor condition={q.showIf} before={before} texts={texts} disabled={disabled} onChange={(c) => onChange({ showIf: c })} />
    </div>
  );
}

// "Only show if <earlier question> <is / is not / …> <answer>".
export function ConditionEditor({
  condition,
  before,
  texts,
  disabled,
  onChange,
  page = false,
}: {
  condition?: Condition;
  before: SurveyQuestion[];
  texts: Texts;
  disabled: boolean;
  onChange: (c: Condition | undefined) => void;
  page?: boolean;
}) {
  const t = useT();
  const targets: ConditionTarget[] = before.flatMap((q) => {
    const label = texts[q.id]?.title;
    if (q.type === "matrix")
      return q.rows.map((row) => ({ field: row.field, label: `${label} – ${row.label}`, options: q.columns, kind: "choice" as const }));
    const target = fieldTarget({ id: q.field, name: label || "", type: storageType[q.type], options: texts[q.id]?.options });
    return target ? [target] : [];
  });
  return <FormConditionEditor condition={condition} targets={targets} disabled={disabled} label={page ? t("Seite nur zeigen, wenn …", "Only show this page if …") : undefined} onChange={onChange} />;
}

export function scaleReversed(q: SurveyQuestion) {
  const r = range(q);
  return q.type === "scale" && r.min! >= r.max!;
}
