// Surveys: a form in "survey" mode – question types beyond the property
// types (stars, NPS, scales, sliders, matrix, ranking, yes/no …), pages,
// text blocks, conditions ("only show if …"), welcome and thank-you screens,
// a closing date, a response limit and one response per person. Every
// answer is still a record: each question is a property of the database
// (a matrix has one per row). Client-safe: the same checks run in the
// browser and on the server.
import { readNumber } from "./table-database";
import { z } from "zod";
import { newTimeRefused, validDateValue } from "@/modules/shared/date-values";
import { isCellNumber, isCellText } from "./empty-value";
import type { Field, FieldType, Row } from "@/modules/shared/types";
import { translate, type Locale } from "@/modules/i18n/i18n";
import { conditionSchema, evaluateLogic, logicPages, type LogicItem } from "./form-logic";

export const surveyTypes = [
  "short",
  "long",
  "single",
  "dropdown",
  "multiple",
  "yesno",
  "rating",
  "nps",
  "scale",
  "slider",
  "number",
  "email",
  "phone",
  "url",
  "date",
  "time",
  "file",
  "matrix",
  "ranking",
] as const;
export type SurveyType = (typeof surveyTypes)[number];

// The property type that stores the answer.
type SurveyStorage = { [K in SurveyType]: FieldType };
export const storageType: SurveyStorage = {
  short: "text",
  long: "text",
  single: "select",
  dropdown: "select",
  multiple: "multiselect",
  yesno: "select",
  rating: "number",
  nps: "number",
  scale: "number",
  slider: "number",
  number: "number",
  email: "email",
  phone: "phone",
  url: "url",
  date: "date",
  time: "text",
  file: "files",
  matrix: "select",
  ranking: "multiselect",
};

export function fieldForQuestionType(q: Pick<SurveyQuestion, "type" | "field" | "id">, type: SurveyType): string {
  // A matrix stores one field per row. Its first field also identifies the question.
  if (q.field.startsWith("new:") || q.type === type) return q.field;
  if (q.type !== "matrix" && type !== "matrix" && storageType[q.type] === storageType[type]) return q.field;
  return `new:${q.id}-${type}`;
}

export const choiceTypes = new Set<SurveyType>(["single", "dropdown", "multiple", "ranking"]);
// Types answered from the question's own list of answers.
export const optionTypes = new Set<SurveyType>([...choiceTypes, "yesno"]);
// Types answered with a number.
export const numberTypes = new Set<SurveyType>(["rating", "nps", "scale", "slider", "number"]);

const fid = z.string().min(1).max(500);
// Conditions are shared with ordinary forms (modules/database-model/form-logic.ts).
export { conditionSchema, conditionMet, type Condition } from "./form-logic";

const questionSchema = z.object({
  kind: z.literal("question"),
  id: z.string().min(1).max(60),
  type: z.enum(surveyTypes),
  // The property holding the answer (a matrix: one per row, in `rows`).
  field: fid,
  // The question as asked (the property is named after it).
  title: z.string().max(300).default(""),
  description: z.string().max(1000).default(""),
  placeholder: z.string().max(200).default(""),
  required: z.boolean().default(false),
  // Choices: an "Other" field and a shuffled order.
  other: z.boolean().default(false),
  randomize: z.boolean().default(false),
  minChoices: z.number().int().min(0).max(100).optional(),
  maxChoices: z.number().int().min(1).max(100).optional(),
  // Numbers, scales, sliders and stars.
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  step: z.number().positive().finite().optional(),
  minLabel: z.string().max(80).default(""),
  maxLabel: z.string().max(80).default(""),
  // Matrix (Likert): rows are properties, columns the answers of each row.
  rows: z.array(z.object({ field: fid, label: z.string().min(1).max(300) })).max(30).default([]),
  columns: z.array(z.string().min(1).max(100)).max(12).default([]),
  showIf: conditionSchema.optional(),
});
const textSchema = z.object({
  kind: z.literal("text"),
  id: z.string().min(1).max(60),
  title: z.string().max(300).default(""),
  body: z.string().max(5000).default(""),
  showIf: conditionSchema.optional(),
});
const pageSchema = z.object({
  kind: z.literal("page"),
  id: z.string().min(1).max(60),
  title: z.string().max(300).default(""),
  // A hidden page break hides its whole page.
  showIf: conditionSchema.optional(),
});
export const surveyItemSchema = z.discriminatedUnion("kind", [questionSchema, textSchema, pageSchema]);
export type SurveyItem = z.infer<typeof surveyItemSchema>;
export type SurveyQuestion = z.infer<typeof questionSchema>;

export const surveySchema = z.object({
  enabled: z.boolean().default(false),
  items: z.array(surveyItemSchema).max(300).default([]),
  welcome: z.object({ enabled: z.boolean().default(false), title: z.string().max(200).default(""), text: z.string().max(3000).default(""), button: z.string().max(60).default("") }).default({ enabled: false, title: "", text: "", button: "" }),
  progress: z.boolean().default(true),
  closesAt: z.string().max(40).optional(),
  limit: z.number().int().min(1).max(1_000_000).optional(),
  onePerPerson: z.boolean().default(false),
  redirect: z.string().max(500).optional(),
  accent: z.enum(["blue", "violet", "green", "orange", "rose", "slate"]).default("blue"),
});
export type Survey = z.infer<typeof surveySchema>;

export const isQuestion = (item: SurveyItem): item is SurveyQuestion => item.kind === "question";
// All properties a question writes to.
export const questionFields = (q: SurveyQuestion) => (q.type === "matrix" ? q.rows.map((r) => r.field) : [q.field]);

// Default ranges per type.
export function range(q: SurveyQuestion) {
  if (q.type === "nps") return { min: 0, max: 10, step: 1 };
  if (q.type === "rating") return { min: 1, max: Math.min(10, Math.max(3, q.max ?? 5)), step: 1 };
  if (q.type === "scale") return { min: q.min ?? 1, max: q.max ?? 5, step: 1 };
  if (q.type === "slider") return { min: q.min ?? 0, max: q.max ?? 100, step: q.step ?? 1 };
  return { min: q.min, max: q.max, step: q.step };
}

const empty = (v: Row["cells"][string]) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);

// The survey's items for the shared evaluator.
export const surveyLogicItems = (survey: Survey): LogicItem[] =>
  survey.items.map((item) => ({ id: item.id, kind: item.kind, fields: isQuestion(item) ? questionFields(item) : [], showIf: item.showIf }));
// Which items are shown for these answers (hidden questions are not
// required and their answers are dropped).
export const surveyLogic = (survey: Survey, values: Row["cells"]) => evaluateLogic(surveyLogicItems(survey), values);

// Pages: groups of items between page breaks (the first page has no break).
// With answers, pages whose break is hidden or that show nothing are left
// out, and `items` holds the shown items only; `key` is the id of the
// page's break ("" for the first page).
export function surveyPages(survey: Survey, values?: Row["cells"]) {
  if (values) {
    const byId = new Map(survey.items.map((i) => [i.id, i]));
    return logicPages(surveyLogicItems(survey), surveyLogic(survey, values)).map((p) => ({
      key: p.brk?.id ?? "",
      title: p.brk ? byId.get(p.brk.id)!.title : "",
      items: p.shown.map((i) => byId.get(i.id)!),
    }));
  }
  const pages: { key: string; title: string; items: SurveyItem[] }[] = [{ key: "", title: "", items: [] }];
  for (const item of survey.items) {
    if (item.kind === "page") pages.push({ key: item.id, title: item.title, items: [] });
    else pages.at(-1)!.items.push(item);
  }
  return pages.filter((p, i) => i === 0 || p.items.length || p.title);
}

// Is the survey open right now?
export function surveyClosed(survey: Survey, responses: number, now = new Date()) {
  if (survey.closesAt && now.toISOString() > survey.closesAt) return "closed" as const;
  if (survey.limit && responses >= survey.limit) return "full" as const;
  return null;
}

const PHONE = /^\+?[0-9 ()/.-]{3,30}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// Checks the answers of the questions that are shown; returns the cells to
// store and messages per property. Files are checked by the form route.
export function validateSurvey(survey: Survey, fields: Field[], values: Row["cells"], locale: Locale = "de") {
  const cells: Row["cells"] = {},
    errors: Record<string, string> = {};
  const say = translate(locale);
  const logic = surveyLogic(survey, values);
  for (const item of survey.items) {
    if (!isQuestion(item) || !logic.shown.has(item.id)) continue;
    const q = item;
    const name = (id: string) => fields.find((f) => f.id === id)?.name || say("Frage", "Question");
    if (q.type === "matrix") {
      for (const row of q.rows) {
        const v = values[row.field];
        if (empty(v)) {
          if (q.required) errors[row.field] = `${row.label}: ${say("Bitte eine Antwort wählen.", "Please choose an answer.")}`;
          continue;
        }
        if (!isCellText(v) || !q.columns.includes(v)) errors[row.field] = `${row.label}: ${say("Ungültige Antwort.", "Invalid answer.")}`;
        else cells[row.field] = v;
      }
      continue;
    }
    const field = fields.find((f) => f.id === q.field);
    if (!field) continue;
    const v = values[q.field];
    const label = name(q.field);
    if (empty(v)) {
      if (q.required) errors[q.field] = `${label}: ${say("Bitte ausfüllen.", "Please answer.")}`;
      continue;
    }
    const bad = (de2: string, en: string) => (errors[q.field] = `${label}: ${say(de2, en)}`);
    const options = field.options || [];
    if (q.type === "file") continue;
    if (["single", "dropdown", "yesno"].includes(q.type)) {
      if (!isCellText(v) || v.length > 300 || (!options.includes(v) && !(q.other && q.type !== "yesno" && v.trim()))) bad("Bitte eine der Antworten wählen.", "Please choose one of the answers.");
      else cells[q.field] = v.trim();
    } else if (q.type === "multiple" || q.type === "ranking") {
      if (!Array.isArray(v) || !v.every((x): x is string => isCellText(x) && x.length <= 300)) {
        bad("Ungültige Auswahl.", "Invalid selection.");
        continue;
      }
      const list = [...new Set(v)];
      const unknown = list.filter((x) => !options.includes(x));
      if (unknown.length > (q.type === "multiple" && q.other ? 1 : 0)) bad("Ungültige Auswahl.", "Invalid selection.");
      else if (q.type === "ranking" && list.length !== options.length) bad("Bitte alle Einträge ordnen.", "Please rank all items.");
      else if (q.minChoices && list.length < q.minChoices) bad(`Bitte mindestens ${q.minChoices} wählen.`, `Please choose at least ${q.minChoices}.`);
      else if (q.maxChoices && list.length > q.maxChoices) bad(`Bitte höchstens ${q.maxChoices} wählen.`, `Please choose at most ${q.maxChoices}.`);
      else cells[q.field] = list;
    } else if (numberTypes.has(q.type)) {
      const n = isCellNumber(v) ? v : (readNumber(String(v)) ?? Number.NaN);
      const r = range(q);
      if (!Number.isFinite(n)) bad("Bitte eine Zahl angeben.", "Please enter a number.");
      else if ((r.min !== undefined && n < r.min) || (r.max !== undefined && n > r.max)) bad(`Bitte zwischen ${r.min ?? "…"} und ${r.max ?? "…"}.`, `Please enter a value between ${r.min ?? "…"} and ${r.max ?? "…"}.`);
      else if (q.type !== "number" && q.type !== "slider" && !Number.isInteger(n)) bad("Bitte eine ganze Zahl.", "Please enter a whole number.");
      else cells[q.field] = n;
    } else {
      if (!isCellText(v)) {
        bad("Ungültige Eingabe.", "Invalid input.");
        continue;
      }
      const text = v.trim();
      if (text.length > (q.type === "long" ? 10000 : 1000)) bad("Zu lang.", "Too long.");
      else if (q.type === "short" && /\n/.test(text)) bad("Bitte nur eine Zeile.", "Please use a single line.");
      else if (q.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) bad("Bitte eine gültige E-Mail-Adresse.", "Please enter a valid e-mail address.");
      else if (q.type === "phone" && !PHONE.test(text)) bad("Bitte eine gültige Telefonnummer.", "Please enter a valid phone number.");
      else if (q.type === "url" && !/^https?:\/\/\S+$/i.test(text)) bad("Bitte eine Adresse mit https://.", "Please enter an address starting with https://.");
      else if (q.type === "date" && !validDateValue(text)) bad("Bitte ein gültiges Datum.", "Please enter a valid date.");
      // A property without time (#327) takes the date only.
      else if (q.type === "date" && newTimeRefused(field, text, undefined)) bad("Bitte nur ein Datum angeben, ohne Uhrzeit.", "Please enter only a date, without a time.");
      else if (q.type === "time" && !TIME.test(text)) bad("Bitte eine Uhrzeit wie 14:30.", "Please enter a time like 14:30.");
      else cells[q.field] = text;
    }
  }
  return { cells, errors };
}

// The id of a new item of a survey or form (question, text block, page break).
export const newItemId = () => Math.random().toString(36).slice(2, 10);

// A new question of a type with sensible defaults (options in the reader's
// language; the property is created when the survey is saved).
type NewQuestion = { question: SurveyQuestion; title: string; options?: string[] };
export function newQuestion(type: SurveyType, locale: Locale): NewQuestion {
  const id = newItemId();
  const base = { kind: "question" as const, id, type, field: `new:${id}`, title: "", description: "", placeholder: "", required: false, other: false, randomize: false, minLabel: "", maxLabel: "", rows: [], columns: [] };
  const t = translate(locale);
  switch (type) {
    case "single":
    case "dropdown":
    case "multiple":
      return { question: base, title: t("Deine Frage", "Your question"), options: [t("Option 1", "Option 1"), t("Option 2", "Option 2"), t("Option 3", "Option 3")] };
    case "ranking":
      return { question: base, title: t("Bring in eine Reihenfolge", "Put in order"), options: ["A", "B", "C"] };
    case "yesno":
      return { question: base, title: t("Ja oder nein?", "Yes or no?"), options: [t("Ja", "Yes"), t("Nein", "No")] };
    case "rating":
      return { question: { ...base, max: 5 }, title: t("Wie zufrieden bist du?", "How satisfied are you?") };
    case "nps":
      return {
        question: { ...base, minLabel: t("Gar nicht wahrscheinlich", "Not at all likely"), maxLabel: t("Sehr wahrscheinlich", "Extremely likely") },
        title: t("Wie wahrscheinlich ist es, dass du uns weiterempfiehlst?", "How likely are you to recommend us?"),
      };
    case "scale":
      return { question: { ...base, min: 1, max: 5, minLabel: t("Stimme gar nicht zu", "Strongly disagree"), maxLabel: t("Stimme voll zu", "Strongly agree") }, title: t("Wie sehr stimmst du zu?", "How much do you agree?") };
    case "slider":
      return { question: { ...base, min: 0, max: 100, step: 1 }, title: t("Wähle einen Wert", "Pick a value") };
    case "matrix":
      return {
        question: {
          ...base,
          rows: [
            { field: `new:${id}-1`, label: t("Aussage 1", "Statement 1") },
            { field: `new:${id}-2`, label: t("Aussage 2", "Statement 2") },
          ],
          columns: [t("Stimme gar nicht zu", "Strongly disagree"), t("Eher nicht", "Disagree"), t("Neutral", "Neutral"), t("Eher ja", "Agree||survey"), t("Stimme voll zu", "Strongly agree")],
        },
        title: t("Bewerte die Aussagen", "Rate the statements"),
      };
    default:
      return {
        question: base,
        title: {
          short: t("Kurze Antwort", "Short answer"),
          long: t("Ausführliche Antwort", "Detailed answer"),
          number: t("Eine Zahl", "A number"),
          email: t("Deine E-Mail-Adresse", "Your e-mail address"),
          phone: t("Deine Telefonnummer", "Your phone number"),
          url: t("Website", "Website"),
          date: t("Datum", "Date"),
          time: t("Uhrzeit", "Time"),
          file: t("Datei hochladen", "Upload a file"),
        }[type] || t("Frage", "Question"),
      };
  }
}
