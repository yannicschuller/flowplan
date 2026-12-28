// Saving a survey from the builder in one step: questions become
// properties (new ones are created, renamed ones keep their answers; a
// changed answer type gets a new property so earlier answers stay), and the
// form settings follow the survey (order, required, hidden, hints).
import { translate, type Locale } from "@/modules/i18n/i18n";
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { HttpError } from "@/modules/platform/http-error";
import { field as fieldSchema } from "@/modules/databases/database-schema";
import { formConfigSchema, formFollowUpSchema, publicFormFields } from "@/modules/database-model/form-settings";
import { formSettings } from "./form-settings-read";
import { cleanFormConfigTexts, cleanSurveyTexts } from "./form-text";
import { isQuestion, newQuestion, optionTypes, questionFields, storageType, surveySchema, type Survey, type SurveyItem } from "@/modules/database-model/survey";
import { colorOptions } from "@/modules/database-model/option-colors";
import type { Field, Page } from "@/modules/shared/types";

const inputSchema = z.object({
  version: z.number().int(),
  survey: surveySchema,
  // Question texts and choices, by question id.
  questions: z.record(z.string().max(60), z.object({ title: z.string().trim().min(1).max(300), options: z.array(z.string().trim().min(1).max(100)).max(60).optional() })),
  form: z
    .object({
      title: z.string().max(200).default(""),
      description: z.string().max(3000).default(""),
      submitLabel: z.string().min(1).max(80),
      successTitle: z.string().min(1).max(200),
      successMessage: z.string().max(3000).default(""),
    })
    // Redirect, confirmation e-mail and team notification.
    .merge(formFollowUpSchema)
    .partial()
    .default({}),
});

// `hidden`: the properties the person does not read; they stay as they are.
export async function saveSurvey(page: Pick<Page, "id">, raw: Parameters<typeof inputSchema.parse>[0], hidden = new Set<string>()) {
  const b = inputSchema.parse(raw);
  const sentForm = z.util.isObject(raw) && z.util.isObject(raw.form) ? raw.form : {};
  const [db] = await orm
    .select({ fields: databasesTable.fields, version: databasesTable.version })
    .from(databasesTable)
    .where(eq(databasesTable.page_id, page.id))
    .limit(1);
  if (!db) throw new HttpError(404, "Datenbank nicht gefunden.");
  if (db.version !== b.version) throw new HttpError(409, "Die Datenbank wurde zwischenzeitlich geändert. Bitte neu laden.");
  const fields: Field[] = JSON.parse(db.fields);
  const before: Field[] = JSON.parse(db.fields);
  const refs = new Map<string, string>();
  const want = (ref: string, name: string, type: Field["type"], options?: string[]) => {
    const existing = ref.startsWith("new:") ? undefined : fields.find((f) => f.id === ref);
    if (existing && hidden.has(existing.id)) {
      refs.set(ref, existing.id);
      return;
    }
    if (existing && existing.type === type) {
      existing.name = name;
      if (options) existing.options = [...new Set(options)];
      refs.set(ref, existing.id);
      return;
    }
    const created: Field = { id: `q${id().slice(0, 7)}`, name: unique(name, fields), type, ...(!!options && { options: [...new Set(options)] }) };
    fields.push(created);
    refs.set(ref, created.id);
  };
  for (const item of b.survey.items) {
    if (!isQuestion(item)) continue;
    const text = b.questions[item.id];
    if (!text) throw new HttpError(400, "Eine Frage hat keinen Text.");
    if (item.type === "matrix") {
      if (!item.rows.length || item.columns.length < 2) throw new HttpError(400, `„${text.title}“: Eine Matrix braucht Zeilen und mindestens zwei Spalten.`);
      for (const row of item.rows) want(row.field, `${text.title} – ${row.label}`.slice(0, 300), "select", item.columns);
      continue;
    }
    const choice = optionTypes.has(item.type);
    if (choice && !text.options?.length) throw new HttpError(400, `„${text.title}“: Bitte mindestens eine Antwort angeben.`);
    want(item.field, text.title, storageType[item.type], choice ? text.options : undefined);
  }
  if (fields.length > 80) throw new HttpError(400, "Eine Datenbank hat höchstens 80 Eigenschaften – bitte weniger Fragen.");
  const map = (ref: string) => refs.get(ref) || ref;
  const items: SurveyItem[] = b.survey.items.map((item) => {
    const showIf = item.showIf ? { ...item.showIf, field: map(item.showIf.field) } : undefined;
    if (!isQuestion(item)) return { ...item, showIf };
    return { ...item, title: b.questions[item.id].title, field: item.type === "matrix" ? map(item.rows[0].field) : map(item.field), rows: item.rows.map((r) => ({ ...r, field: map(r.field) })), showIf };
  });
  // Conditions may only look at questions before them.
  const seen = new Set<string>();
  for (const item of items) {
    if (item.showIf && !seen.has(item.showIf.field)) throw new HttpError(400, "Eine Bedingung verweist auf eine spätere oder fehlende Frage.");
    if (isQuestion(item)) questionFields(item).forEach((f) => seen.add(f));
  }
  const survey: Survey = cleanSurveyTexts({ ...b.survey, items });
  // Answers that are new options get their colours (#868).
  colorOptions(fields, before);
  const stored = z.array(fieldSchema).max(80).parse(fields);
  await orm
    .update(databasesTable)
    .set({ fields: JSON.stringify(stored), version: sql`${databasesTable.version} + 1` })
    .where(eq(databasesTable.page_id, page.id));

  // Form settings follow the survey, so other places show the same questions.
  const previous = await formSettings(page.id);
  const config = previous?.config || formConfigSchema.parse({});
  const questions = items.filter(isQuestion);
  const asked = questions.flatMap(questionFields);
  const next = cleanFormConfigTexts(formConfigSchema.parse({
    ...config,
    // Only the settings sent (defaults of the others must not overwrite them).
    ...Object.fromEntries(Object.entries(b.form).filter(([k, v]) => v !== undefined && k in sentForm)),
    fieldOrder: asked,
    requiredFields: questions.filter((q) => q.required).flatMap(questionFields),
    hiddenFields: publicFormFields(stored, true)
      .map((f) => f.id)
      .filter((f) => !asked.includes(f)),
    descriptions: Object.fromEntries(questions.filter((q) => q.description).map((q) => [q.field, q.description])),
    questionStyles: Object.fromEntries(
      questions.flatMap((q) => (q.type === "long" ? [[q.field, "long"]] : ["single", "yesno"].includes(q.type) ? [[q.field, "buttons"]] : [])),
    ),
    survey,
  }));
  await orm
    .insert(formsTable)
    .values({
      page_id: page.id,
      token: id(),
      enabled: previous?.enabled ?? 0,
      internal: previous?.internal ?? 1,
      anonymous: previous?.anonymous ?? 0,
      config: JSON.stringify(next),
    })
    .onConflictDoUpdate({ target: formsTable.page_id, set: { config: sql`excluded.config` } });
  return { fields: Object.fromEntries(refs), survey };
}

function unique(name: string, fields: Field[]) {
  let candidate = name.slice(0, 300);
  for (let n = 2; fields.some((f) => f.name === candidate); n++) candidate = `${name.slice(0, 290)} (${n})`;
  return candidate;
}

// A starter survey for the "Survey" template: recommendation (NPS), what
// people use, and an open question for low scores.
export async function starterSurvey(pageId: string, locale: Locale) {
  const say = translate(locale);
  const version = (await orm.select({ version: databasesTable.version }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]!.version;
  const nps = newQuestion("nps", locale),
    use = newQuestion("multiple", locale),
    why = newQuestion("long", locale);
  use.title = say("Was nutzt du am meisten?", "What do you use most?");
  use.options = [say("Dokumente", "Documents"), say("Datenbanken", "Databases"), say("Whiteboards", "Whiteboards"), say("Journal", "Journal")];
  why.title = say("Was sollten wir besser machen?", "What should we improve?");
  nps.question.required = true;
  why.question.showIf = { field: nps.question.field, op: "lte", value: "6" };
  return await saveSurvey(
    { id: pageId },
    {
      version,
      survey: { enabled: true, items: [nps.question, use.question, why.question], welcome: { enabled: true, title: "", text: "", button: "" } },
      questions: Object.fromEntries([nps, use, why].map((q) => [q.question.id, { title: q.title, options: q.options }])),
      form: { submitLabel: say("Absenden", "Submit"), successTitle: say("Danke für deine Antwort!", "Thanks for your answer!") },
    },
  );
}
