import { aliasList } from "@/modules/shared/aliases";
import { parseNumber } from "./table-database";
import { isMultiPerson, MAX_PEOPLE, personCell, personIds } from "./person-values";
import { numberCell } from "./field-format";
import { z } from "zod";
import { newTimeRefused, validDateValue } from "@/modules/shared/date-values";
import { isCellText } from "./empty-value";
import type { Field, Row } from "@/modules/shared/types";
import { isRequired } from "./field-required";
import { richAnswerEmpty, richTarget } from "./form-rich-text";
import { isQuestion, questionFields, surveyLogic, surveySchema, validateSurvey } from "./survey";
import { conditionSchema, evaluateLogic, validRedirect, type Condition, type LogicItem } from "./form-logic";
import { cleanSuggestionList, SUGGESTION_LIST_ITEM_MAX, SUGGESTION_LIST_MAX } from "./form-suggestion-list";
// Text blocks and page breaks between the questions of an ordinary form:
// placed before a question (`before`, a property id) or at the end ("").
export const formBlockSchema = z.object({
  id: z.string().min(1).max(60),
  kind: z.enum(["text", "page"]),
  before: z.string().max(500).default(""),
  title: z.string().max(300).default(""),
  body: z.string().max(5000).default(""),
  showIf: conditionSchema.optional(),
});
export type FormBlock = z.infer<typeof formBlockSchema>;
// What happens after an answer arrived; shared by forms and surveys.
const followUpFields = {
  // Thank-you page: then go to this address (https only; {Question}
  // placeholders after the host) after this many seconds.
  redirectUrl: z.string().max(500).refine(validRedirect, "Bitte eine Adresse mit https:// angeben.").default(""),
  redirectDelay: z.number().int().min(0).max(60).default(3),
  // A copy of the answers by e-mail to the person who answered.
  confirmation: z
    .object({
      enabled: z.boolean().default(false),
      subject: z.string().max(200).default(""),
      message: z.string().max(3000).default(""),
    })
    .default({ enabled: false, subject: "", message: "" }),
  // Members told about each new answer (notification kind "guest").
  notifyMembers: z.array(z.string().max(60)).max(50).default([]),
};
export const formFollowUpSchema = z.object(followUpFields);
// Answers per hour of a form that is not anonymous and public; such a form
// may raise its own limit up to this.
export const FORM_ANSWERS_PER_HOUR = 1000;
// Limits of anonymous public forms (#847, modules/forms/form-protection.ts):
// answers per sender (keyed address) and ten minutes, answers per hour for
// the whole form. The share settings offer 1 up to `max`.
export const ANSWER_LIMITS = {
  perSender: { default: 5, max: 100 },
  perHour: { default: 200, max: FORM_ANSWERS_PER_HOUR },
} as const;
export const formConfigSchema = z.object({
  title: z.string().max(200).default(""),
  description: z.string().max(3000).default(""),
  submitLabel: z.string().min(1).max(80).default("Antwort senden"),
  successTitle: z.string().min(1).max(200).default("Vielen Dank!"),
  successMessage: z
    .string()
    .max(3000)
    .default("Deine Antwort wurde gespeichert."),
  fieldOrder: z.array(z.string()).max(80).default([]),
  hiddenFields: z.array(z.string()).max(80).default([]),
  requiredFields: z.array(z.string()).max(80).default([]),
  descriptions: z.record(z.string(), z.string().max(1000)).default({}),
  // How a question is asked: long text, choice buttons or a 1–10 scale.
  questionStyles: z
    .record(z.string(), z.enum(["long", "buttons", "scale"]))
    .default({}),
  // Long text questions that take formatting and pictures (#1269,
  // modules/database-model/form-rich-text.ts) and where their answer goes: the record's
  // document or the question's own property. Without an entry a long text
  // question stays a plain text field (forms saved before keep theirs).
  richText: z.record(z.string(), z.enum(["document", "property"])).default({}),
  // Customer portal: each request gets a private link with its status and a
  // conversation with the team; these properties are shown there.
  portal: z.boolean().default(false),
  portalFields: z.array(z.string()).max(80).default([]),
  // Conditions per question ("only show if …"), text blocks, page breaks and
  // a progress bar for ordinary forms (surveys keep theirs in `survey`).
  logic: z.record(z.string(), conditionSchema).default({}),
  blocks: z.array(formBlockSchema).max(100).default([]),
  progress: z.boolean().default(true),
  // Earlier answers suggested while typing a short text question (#374):
  // the person's own answers or all answers they may read. Only forms for
  // signed-in members that record who answered offer them
  // (modules/forms/form-suggestions.ts); a question without an entry gets none.
  suggestions: z.record(z.string(), z.enum(["own", "all"])).default({}),
  // Fixed suggestions per text question (#385, modules/database-model/form-suggestion-list.ts):
  // the author's own entries, offered in every form, public ones too.
  // Trimmed and without duplicates; questions without entries drop out.
  suggestionLists: z
    .record(
      z.string().max(100),
      z
        .array(z.string().max(1000))
        .max(1000)
        .transform(cleanSuggestionList)
        .pipe(
          z
            .array(z.string().max(SUGGESTION_LIST_ITEM_MAX, `Vorschläge dürfen höchstens ${SUGGESTION_LIST_ITEM_MAX} Zeichen lang sein.`))
            .max(SUGGESTION_LIST_MAX, `Höchstens ${SUGGESTION_LIST_MAX} Vorschläge pro Frage.`),
        ),
    )
    .refine((lists) => Object.keys(lists).length <= 80, "Zu viele Vorschlagslisten.")
    .transform((lists) => Object.fromEntries(Object.entries(lists).filter(([, list]) => list.length)))
    .default({}),
  ...followUpFields,
  answerLimits: z
    .object({
      perSender: z.number().int().min(1).max(ANSWER_LIMITS.perSender.max).default(ANSWER_LIMITS.perSender.default),
      perHour: z.number().int().min(1).max(ANSWER_LIMITS.perHour.max).default(ANSWER_LIMITS.perHour.default),
    })
    .default({ perSender: ANSWER_LIMITS.perSender.default, perHour: ANSWER_LIMITS.perHour.default }),
  // Survey mode (modules/database-model/survey.ts): question types, pages, conditions …
  survey: surveySchema.optional(),
});
// The stored defaults are German; readers see them in their language as
// long as nobody changed them.
export function localizedFormTexts(
  config: Pick<FormConfig, "submitLabel" | "successTitle" | "successMessage">,
  t: (de: string, en: string) => string,
) {
  return {
    submitLabel: config.submitLabel === "Antwort senden" ? t("Antwort senden", "Send answer") : config.submitLabel,
    successTitle: config.successTitle === "Vielen Dank!" ? t("Vielen Dank!", "Thank you!") : config.successTitle,
    successMessage:
      config.successMessage === "Deine Antwort wurde gespeichert."
        ? t("Deine Antwort wurde gespeichert.", "Your answer has been saved.")
        : config.successMessage,
  };
}
// Where the thank-you page leads; surveys saved before the shared setting
// kept their address in `survey.redirect` (followed only with https).
export function formRedirect(config: Pick<FormConfig, "redirectUrl" | "redirectDelay" | "survey">) {
  const legacy = config.survey?.redirect || "";
  const url = config.redirectUrl || (validRedirect(legacy) ? legacy : "");
  return url ? { url, delay: config.redirectUrl ? config.redirectDelay : 3 } : undefined;
}
export type QuestionStyle = "long" | "buttons" | "scale";
export const SCALE_MIN = 1,
  SCALE_MAX = 10;
// Styles that fit a property type; others are ignored.
export function questionStyles(field: Field): QuestionStyle[] {
  if (field.type === "text") return ["long"];
  if (field.type === "select") return ["buttons"];
  if (field.type === "number" && field.rollupDisplay !== "rating")
    return ["scale"];
  return [];
}
export function questionStyle(field: Field, config: FormConfig) {
  const style = config.questionStyles?.[field.id];
  return style && questionStyles(field).includes(style) ? style : undefined;
}
export type SuggestionScope = "own" | "all";
// Questions that can suggest earlier answers: one-line text.
export const suggestible = (field: Field, config: FormConfig) =>
  field.type === "text" && questionStyle(field, config) !== "long";
// The scope of a question's suggestions, if they are on and fit it.
export function suggestionScope(field: Field, config: FormConfig): SuggestionScope | undefined {
  return suggestible(field, config) ? config.suggestions?.[field.id] : undefined;
}
// A question's fixed suggestions (#385), if it can have them.
export function suggestionList(field: Field, config: FormConfig): string[] | undefined {
  const list = suggestible(field, config) ? config.suggestionLists?.[field.id] : undefined;
  return list?.length ? list : undefined;
}
// Server-side suggestions read other answers, so only forms restricted to
// signed-in members that record who answered offer them.
export const formSuggestionsAllowed = (form: { internal?: number | boolean | null; anonymous?: number | boolean | null } | null | undefined) =>
  !!form?.internal && !form?.anonymous;
// Properties a customer sees in the customer portal (modules/forms/service-desk.ts):
// no people, relations or files.
export const portalVisible = (f: Pick<Field, "type">) => !["person", "relation", "created_by", "updated_by", "files"].includes(f.type);
// Forms that take answers without an account: the spam protection of
// modules/forms/form-protection.ts applies to them.
export const protectedForm = (form: { anonymous?: number | boolean | null; internal?: number | boolean | null }) =>
  !!form.anonymous && !form.internal;
const PHONE = /^\+?[0-9 ()/.-]{3,30}$/;
export type FormConfig = z.infer<typeof formConfigSchema>;
export const FORM_FILES_PER_QUESTION = 5;
export const FORM_FILE_BYTES = 10 * 1024 * 1024;
export const FORM_TOTAL_BYTES = 25 * 1024 * 1024;
// Required properties of the database (#443, modules/database-model/field-required.ts) are
// required questions in every form and survey that asks them – on top of
// the form's own "Pflichtfeld" ticks, which stay as they are. Applied where
// a form is shown and checked, never to the stored settings.
export function withRequiredProperties<T extends FormConfig>(fields: Field[], config: T): T {
  const required = fields.filter(isRequired).map((f) => f.id);
  if (!required.length) return config;
  const ids = new Set(required);
  return {
    ...config,
    requiredFields: [...new Set([...config.requiredFields, ...required])],
    ...(!!config.survey &&
        {
          survey: {
            ...config.survey,
            items: config.survey.items.map((item) =>
              isQuestion(item) && !item.required && item.type !== "matrix" && ids.has(item.field) ? { ...item, required: true } : item,
            ),
          },
        }),
  };
}
// People and relations reveal members and records, so only forms restricted
// to workspace members ask for them.
export function publicFormFields(fields: Field[], internal = false) {
  return fields.filter(
    (f) =>
      ![
        "formula",
        "rollup",
        "created_at",
        "updated_at",
        "created_by",
        "updated_by",
        "id",
        "progress",
        "time",
        "sla",
        "last_contact",
        "next_step",
        ...(internal ? [] : ["person", "relation"]),
      ].includes(f.type),
  );
}
// Sorts properties by the form's question order; those not in it come last.
export const byFieldOrder = (order: string[]) => {
  const place = (f: Field) => (order.includes(f.id) ? order.indexOf(f.id) : 999);
  return (a: Field, b: Field) => place(a) - place(b);
};
export function orderedFormFields(
  fields: Field[],
  config: FormConfig,
  internal = false,
) {
  return publicFormFields(fields, internal)
    .filter((f) => !config.hiddenFields.includes(f.id))
    .sort(byFieldOrder(config.fieldOrder));
}
// An ordinary form in order: questions with the text blocks and page
// breaks placed before them; blocks at the end (or before a question that
// is not asked) come last.
export type FormItem =
  | { kind: "question"; id: string; field: Field; showIf?: Condition }
  | (FormBlock & { kind: "text" | "page" });
export function formItems(fields: Field[], config: FormConfig, internal = false): FormItem[] {
  const questions = orderedFormFields(fields, config, internal);
  const asked = new Set(questions.map((f) => f.id));
  const items: FormItem[] = [];
  for (const f of questions) {
    items.push(...config.blocks.filter((b) => b.before === f.id));
    items.push({ kind: "question", id: f.id, field: f, showIf: config.logic[f.id] });
  }
  items.push(...config.blocks.filter((b) => !asked.has(b.before)));
  // A condition may only look at a question before it.
  const seen = new Set<string>();
  return items.map((item) => {
    const valid = !item.showIf || seen.has(item.showIf.field);
    if (item.kind === "question") seen.add(item.id);
    return valid ? item : { ...item, showIf: undefined };
  });
}
export const formLogicItems = (items: FormItem[]): LogicItem[] =>
  items.map((i) => ({ id: i.id, kind: i.kind, fields: i.kind === "question" ? [i.id] : [], showIf: i.showIf }));
// Which questions are shown for these answers – surveys and forms alike.
export function formLogic(fields: Field[], config: FormConfig, values: Row["cells"], internal = false) {
  if (config.survey?.enabled) return surveyLogic(config.survey, values);
  return evaluateLogic(formLogicItems(formItems(fields, config, internal)), values);
}
// An answer without any answer (#1564): every question left empty, white
// space or unticked. The server refuses it and the form asks for at least
// one answer. Values of questions hidden by conditions and unknown keys do
// not count, nor do the defaults the record gets afterwards. Where only
// checkboxes are asked, leaving them unticked is an answer ("none of
// these"); a form that asks nothing can always be sent.
export const EMPTY_FORM_ANSWER = "Bitte fülle mindestens ein Feld aus.";
export function emptyFormAnswer(fields: Field[], config: FormConfig, values: Record<string, unknown>, internal = false) {
  const given = (value: unknown) =>
    typeof value === "string" ? !!value.trim() : Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== false;
  if (config.survey?.enabled) {
    const { shown } = surveyLogic(config.survey, values);
    const questions = config.survey.items.filter(isQuestion).filter((q) => shown.has(q.id));
    return questions.length > 0 && !questions.some((q) => questionFields(q).some((key) => given(values[key])));
  }
  const { hiddenFields } = evaluateLogic(formLogicItems(formItems(fields, config, internal)), values);
  const questions = orderedFormFields(fields, config, internal).filter((f) => !hiddenFields.has(f.id));
  if (questions.every((f) => f.type === "checkbox")) return false;
  return !questions.some((f) => given(values[f.id]) && !(richTarget(f, config) && richAnswerEmpty(values[f.id])));
}
export function validateFormValues(
  fields: Field[],
  config: FormConfig,
  values: Row["cells"],
  internal = false,
) {
  if (config.survey?.enabled) {
    const result = validateSurvey(config.survey, fields, values);
    const logic = surveyLogic(config.survey, values);
    // Files: the uploaded addresses the form route put in (or File objects
    // in the browser); checked like in ordinary forms.
    for (const item of config.survey.items)
      if (isQuestion(item) && item.type === "file" && logic.shown.has(item.id)) {
        const value = values[item.field];
        if (Array.isArray(value) && value.length) {
          if (value.length > FORM_FILES_PER_QUESTION) result.errors[item.field] = "Zu viele Dateien.";
          else if (value.every((v) => isCellText(v) && /^\/api\/files\/[0-9a-f-]{36}$/i.test(v))) result.cells[item.field] = value;
          else if (!value.every((v) => globalThis.File !== undefined && v instanceof File)) result.errors[item.field] = "Ungültige Datei.";
        } else if (item.required && item.kind === "question") result.errors[item.field] = "Bitte eine Datei wählen.";
      }
    return result;
  }
  const cells: Row["cells"] = {},
    errors: Record<string, string> = {};
  // Questions hidden by conditions are not required; their answers are
  // dropped.
  const logic = evaluateLogic(formLogicItems(formItems(fields, config, internal)), values);
  for (const f of orderedFormFields(fields, config, internal)) {
    if (logic.hiddenFields.has(f.id)) continue;
    const value = values[f.id],
      required = config.requiredFields.includes(f.id),
      empty =
        value === undefined ||
        value === null ||
        value === "" ||
        (isCellText(value) && !value.trim()) ||
        (Array.isArray(value) && !value.length) ||
        (f.type === "checkbox" && value === false);
    if (required && empty) {
      errors[f.id] = `${f.name}: Bitte ausfüllen.`;
      continue;
    }
    if (value === undefined) continue;
    if (value === null) {
      if (f.type === "number") cells[f.id] = null;
      continue;
    }
    try {
      if (f.type === "checkbox") cells[f.id] = z.boolean().parse(value);
      else if (f.type === "number") {
        // A number written as text ("199,99", #1411) is read like an
        // imported one; the form itself sends numbers.
        const read = isCellText(value) ? (value.trim() ? (parseNumber(value) ?? Number.NaN) : null) : value;
        const number = numberCell(f, read);
        cells[f.id] = number;
        if (
          questionStyle(f, config) === "scale" &&
          number !== null &&
          (!Number.isInteger(number) || number < SCALE_MIN || number > SCALE_MAX)
        )
          throw new Error();
      } else if (f.type === "multiselect") {
        const selected = z.array(z.string()).max(100).parse(value);
        if (selected.some((v) => !f.options?.includes(v))) throw new Error();
        cells[f.id] = [...new Set(selected)];
      } else if (f.type === "person" && (Array.isArray(value) || isMultiPerson(f))) {
        // Several people (#535): a list of ids; one id for a property with one.
        const ids = personIds(z.union([z.string().max(100), z.array(z.string().max(100)).max(MAX_PEOPLE)]).parse(value));
        if (!isMultiPerson(f) && ids.length > 1) throw new Error();
        cells[f.id] = personCell(f, ids);
      } else if (f.type === "relation") {
        const ids = z.array(z.string().uuid()).max(100).parse(value);
        cells[f.id] = [...new Set(ids)];
      } else if (f.type === "files") {
        // Files are attached by the server from the submitted uploads.
        if (!Array.isArray(value)) throw new Error();
        if (value.length > FORM_FILES_PER_QUESTION) throw new Error();
        if (value.every((v) => isCellText(v)))
          cells[f.id] = z
            .array(z.string().regex(/^\/api\/files\/[0-9a-f-]{36}$/i))
            .parse(value);
        else if (
          !value.every((v) => globalThis.File !== undefined && v instanceof File)
        )
          throw new Error();
      } else if (f.type === "aliases")
        cells[f.id] = aliasList(z.array(z.string().max(100)).max(10).parse(value));
      else if (f.type === "checklist")
        cells[f.id] = z
          .array(
            z.object({
              text: z.string().trim().min(1).max(500),
              done: z.boolean(),
            }),
          )
          .max(100)
          .parse(value);
      else {
        const text = z.string().max(10000).parse(value);
        if (f.type === "select" && text && !f.options?.includes(text))
          throw new Error();
        if (f.type === "email" && text) z.email().parse(text);
        if (f.type === "phone" && text && !PHONE.test(text)) throw new Error();
        if (
          f.type === "text" &&
          questionStyle(f, config) !== "long" &&
          text.includes("\n")
        )
          throw new Error();
        if (f.type === "url" && text)
          z.url({ protocol: /^https?$/ }).parse(text);
        if (f.type === "date" && text) {
          if (!validDateValue(text)) throw new Error();
          // "Mit Uhrzeit" off (#327): the form asks for the date only.
          if (newTimeRefused(f, text, undefined)) {
            errors[f.id] = `${f.name}: Bitte nur ein Datum angeben, ohne Uhrzeit.`;
            continue;
          }
        }
        cells[f.id] = text;
      }
    } catch {
      errors[f.id] = `${f.name}: Bitte eine gültige Eingabe verwenden.`;
    }
  }
  return { cells, errors };
}
