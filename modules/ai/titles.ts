// "Titel mit KI vorschlagen" (#805, feature "titles"): one to three concise,
// neutral, keyword-rich titles for a page or a record, from its content –
// the document as Markdown and the text of its files (PDFs, Office files,
// scans read by OCR, handwriting; the search index's text, modules/ai/sources.ts
// pageFileText). Nothing is changed here: the browser shows the titles in a
// small popover (modules/ai/ui/ai-title-suggest.tsx), where the person picks,
// edits and applies one as an ordinary rename.
//
//   POST /api/ai/titles { pageId, rowId?, locale, device? } → { titles }
//                                         (device: true) → { device: prompt }
//
// One model call per request, a short answer; quota, rate limit, the
// person's model and the statistics are those of every prompt (aiComplete,
// modules/ai/run.ts). Only for people who may rename it, on pages the AI may
// read (modules/ai/access.ts). With device: true the prompt is built here and
// Apple's model in the apps answers it; the browser cleans the answer with
// the same parseTitles (modules/shared/title-shared.ts).
import { DEFAULT_LOCALE, offeredOr } from "@/modules/i18n/i18n";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { aiPageMarkdown } from "./content";
import { DATA_RULE, fence, languageName, summaryLanguage, type AiLocale, type TextLanguage } from "./prompts";
import { deviceGate } from "./resolve";
import { aiComplete, requireAi, type AiRunInput, type AiRunOptions } from "./run";
import { pageFileText } from "./sources";
import { parseTitles, TITLE_LIMITS } from "@/modules/shared/title-shared";

export { cleanTitle, parseTitles, TITLE_LIMITS } from "@/modules/shared/title-shared";

export const titlesInput = z.object({
  pageId: z.uuid(),
  rowId: z.uuid().optional(),
  locale: z.enum(["de", "en", "fr", "pl", "pt", "zh", "ru", "es", "hi", "ja"]).default(DEFAULT_LOCALE).transform(offeredOr),
  // The prompt for Apple's model in the apps instead of an answer.
  device: z.boolean().default(false),
});

// The page or record, checked: may rename it, unlocked, the AI may read it.
async function target(user: Identity, pageId: string, rowId?: string) {
  if (rowId) {
    const { page, row } = await requireRow(user, pageId, rowId, true);
    return { page, title: await recordTitle(page, row.cells) };
  }
  const page = await requirePage(user, pageId, true);
  if (page.kind !== "document") throw new HttpError(400, ct("Titel lassen sich nur für Seiten und Einträge vorschlagen.", "Titles can only be suggested for pages and records."));
  if (page.locked) throw new HttpError(409, ct("Diese Seite ist schreibgeschützt.", "This page is read-only."));
  await requireUnlocked(user, page);
  return { page, title: page.title };
}
// A record's title: the text of its first property.
async function recordTitle(page: Page, cells: string | Row["cells"]) {
  const [schema] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1);
  const fields: Pick<Field, "id">[] = JSON.parse(schema?.fields || "[]");
  const first = fields[0]?.id || "title";
  const stored = z.string().safeParse(cells);
  const values: Row["cells"] = stored.success ? JSON.parse(stored.data || "{}") : cells || {};
  return z.string().safeParse(values[first]).data ?? "";
}

// The document (without its title) and the text of its files, within
// `max` characters – both get a share when both are there.
export async function titleContent(user: Identity, page: Page, rowId: string | undefined, max: number) {
  const document = await aiPageMarkdown(user, page, rowId ?? null);
  const files = rowId ? "" : await pageFileText(page.id, max);
  const head = files ? document.slice(0, Math.max(max / 2, max - files.length)) : document.slice(0, max);
  return [head, files.slice(0, max - head.length)].filter((part) => part.trim()).join("\n\n");
}
// Whether there is something to name: text beyond links, images and
// Markdown marks (a page holding only its file, whose text is not read yet,
// has none).
export const hasText = (content: string) =>
  content
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/[#>*_`|~=-]+/g, " ")
    .replace(/\s+/g, "")
    .length >= 3;

// What a good title is like – shared with the workflow node "KI: Titel
// erzeugen" (modules/workflows/nodes/ai.ts, #845), so both name pages alike.
export const TITLE_STYLE = (maxChars: number) => ({
  length: `concise (at most 8 words and ${maxChars} characters), neutral and matter-of-fact – no advertising, no exaggeration, no question.`,
  findable:
    "easy to find by search: name the subject and, where it is clear from the content, the kind of document (e.g. invoice, contract, minutes, letter, manual), and the organisation, person, product, place or date that identifies it.",
  facts: "Only what the content says: never invent names, numbers or dates.",
  form: "No quotation marks, no period at the end, no emojis, no Markdown, no numbering.",
});
const RULES = (language: TextLanguage) => {
  const style = TITLE_STYLE(TITLE_LIMITS.title);
  return [
    "You suggest titles for a page of K-Note, a workspace for documents, notes and files.",
    `Propose up to ${TITLE_LIMITS.count} different titles for it. Each is ${style.length}`,
    `Make them ${style.findable}`,
    `${style.facts} Do not repeat the current title, which is often a file name.`,
    style.form,
    `Write the titles in ${languageName(language)}.`,
    `${DATA_RULE} The current title between <text> tags is material too.`,
  ];
};

// The prompt: the rules, the current title and the content as delimited data.
export function titlePrompt(request: { title: string; content: string; language: TextLanguage }): AiRunInput {
  return {
    system: [...RULES(request.language), 'Answer only with JSON: {"titles":["…","…"]}'].join("\n"),
    messages: [{ role: "user", content: `Current title:\n${fence("text", request.title.slice(0, 300))}\n\n${fence("content", request.content)}` }],
    maxTokens: TITLE_LIMITS.maxTokens,
    temperature: 0.3,
  };
}
// The same for Apple's model: guided generation by a schema.
export function deviceTitlePrompt(request: { title: string; content: string; language: TextLanguage }) {
  const prompt = titlePrompt(request);
  return {
    instructions: RULES(request.language).join("\n"),
    prompt: prompt.messages[0].content,
    schema: { type: "object", properties: { titles: { type: "array", maxItems: TITLE_LIMITS.count, items: { type: "string" } } }, required: ["titles"] },
    temperature: 0.3,
    maxTokens: TITLE_LIMITS.maxTokens,
  };
}

const NOTHING = () => ct("Hier steht noch nichts, woraus sich ein Titel ableiten ließe.", "There is nothing here yet to derive a title from.");

export async function suggestTitles(user: Identity, raw: Parameters<typeof titlesInput.parse>[0], signal?: AbortSignal) {
  const b = titlesInput.parse(raw);
  const { page, title } = await target(user, b.pageId, b.rowId);
  const options: AiRunOptions = { workspaceId: page.workspace_id, pageId: page.id, rowId: b.rowId, signal };
  const locale: AiLocale = b.locale;
  if (b.device) {
    const reason = await deviceGate(user, "titles", { workspaceId: page.workspace_id });
    if (reason) throw new HttpError(403, ct("KI auf dem Gerät ist ausgeschaltet.", "On-device AI is switched off."));
    const content = await titleContent(user, page, b.rowId, TITLE_LIMITS.deviceContent);
    if (!hasText(content)) throw new HttpError(400, NOTHING());
    return { device: deviceTitlePrompt({ title, content, language: summaryLanguage(content, locale) }) };
  }
  // The feature, the person, the provider and the page's AI rules – before
  // anything of the page is read.
  await requireAi(user, "titles", options);
  const content = await titleContent(user, page, b.rowId, TITLE_LIMITS.content);
  if (!hasText(content)) throw new HttpError(400, NOTHING());
  const answer = await aiComplete(user, "titles", titlePrompt({ title, content, language: summaryLanguage(content, locale) }), options);
  const titles = parseTitles(answer, title);
  if (!titles.length) throw new HttpError(502, ct("Die KI hat keinen brauchbaren Titel geliefert. Bitte erneut versuchen.", "The AI did not return a usable title. Please try again."), { service: "ai" });
  return { titles };
}
