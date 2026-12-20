// Browser side of the AI core: is a feature usable, may the AI read this
// page, and streaming an answer from POST /api/ai/run (see modules/ai/index.ts).
import { AI_CARD_TYPES } from "@/modules/shared/flashcards-shared";
import { z } from "zod";
import type { WriteRequest } from "@/modules/shared/prompts";
import type { ProposeCardsInput, addCardsInput } from "./flashcards";
import { serverMessage } from "@/modules/i18n/server-message";
import { AiRequestError, postJson, recognizeHandwritingAi } from "@/modules/ui/ai-request";
import { AI_REASON_TEXT, AI_STREAM_ERROR_MARK as MARK, type AiFeature, type AiReason } from "@/modules/shared/features";
import { databaseNote } from "./database-note";
import type { ResolvedTitle } from "./title-links";

// Whether the feature can be used (boot.ai from the bootstrap), and whether the AI may read
// this page (false: show "KI hat keinen Zugriff"): modules/shared/ai-usable.ts.
export { aiUsable, aiPageReadable } from "@/modules/shared/ai-usable";
export const aiReasonText = (reason: AiReason | undefined, t: (de: string, en: string) => string) =>
  reason ? t(AI_REASON_TEXT[reason][0], AI_REASON_TEXT[reason][1]) : "";

export { AiRequestError, recognizeHandwritingAi };

export type StreamAiOptions = {
  feature: AiFeature;
  workspaceId: string;
  // The page or record whose content is in the prompt.
  pageId?: string;
  rowId?: string;
  system?: string;
  messages: { role: "user" | "assistant"; content: string }[];
  maxTokens?: number;
  temperature?: number;
  // Abort to stop the answer (and the provider).
  signal?: AbortSignal;
  // Called with each piece and the text so far.
  onText?: (piece: string, text: string) => void;
};

function browserZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

// Streams the answer; resolves with the whole text. Rejects with
// AiRequestError (localized message), or an AbortError when aborted.
export async function streamAi({ signal, onText, ...body }: StreamAiOptions): Promise<string> {
  return streamAiFrom("/api/ai/run", body, { signal, onText });
}

type StreamBody =
  | Omit<StreamAiOptions, "signal" | "onText">
  | Omit<AskOptions, "signal" | "onText" | "onSources">
  | { question: string }
  | { journalId: string; from: string; to: string; locale: string }
  | (Partial<Pick<WriteRequest, "action" | "text" | "instruction" | "tone" | "language">> & {
      pageId?: string;
      rowId?: string;
      rowIds?: string[];
      locale?: string;
      context?: boolean;
      capture?: boolean;
      links?: boolean;
    });

// The same for the other AI endpoints that answer with a text stream
// (/api/ai/write, /api/ai/summarize). `onResponse` sees the response
// before the text (headers such as X-Flowplan-AI-Included).
export async function streamAiFrom(
  url: string,
  body: StreamBody,
  { signal, onText, onResponse }: { signal?: AbortSignal; onText?: (piece: string, text: string) => void; onResponse?: (response: Response) => void } = {},
): Promise<string> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // The reader's time zone: which day a journal day's "An diesem Tag
    // erledigt" covers when the page goes along (#273).
    body: JSON.stringify({ zone: browserZone(), ...body }),
    signal,
  });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    throw new AiRequestError(serverMessage(data?.error || "Die KI-Anfrage ist fehlgeschlagen."), response.status);
  }
  onResponse?.(response);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "",
    tail = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      if (tail || chunk.includes(MARK)) {
        const [piece, rest = ""] = (tail ? "" : chunk).split(MARK);
        if (piece) {
          text += piece;
          onText?.(piece, text);
        }
        tail += tail ? chunk : MARK + rest;
        continue;
      }
      text += chunk;
      onText?.(chunk, text);
    }
  } finally {
    reader.releaseLock();
  }
  if (tail) {
    let message = "Die KI-Anfrage ist fehlgeschlagen.";
    try {
      message = JSON.parse(tail.slice(MARK.length)).error || message;
    } catch {}
    throw new AiRequestError(serverMessage(message), 502);
  }
  return text;
}

// ---- Ask the workspace (POST /api/ai/ask, modules/ai/ask.ts) ----

// Sources of kind "help" are sections of the Flowplan help: no pageId, a url.
export type AskSource = { n: number; pageId: string; rowId?: string; title: string; pageTitle?: string; kind: string; workspaceId?: string; workspaceName?: string; url?: string };
export type AskScope = { kind: "workspace" } | { kind: "page"; pageId: string } | { kind: "space"; spaceId: string } | { kind: "all" } | { kind: "help" };
// Opens a help source on docs.flowplan.org; only that address is trusted.
export const helpSourceUrl = (s: AskSource) => (s.kind === "help" && s.url?.startsWith("https://docs.flowplan.org/") ? s.url : null);
export type AskOptions = {
  workspaceId: string;
  question: string;
  // Earlier turns of the conversation (the server keeps none).
  history: { role: "user" | "assistant"; content: string }[];
  scope: AskScope;
  // "Diese Seite": the open page goes along in full (#135).
  page?: { pageId: string };
  signal?: AbortSignal;
  // The numbered sources, as soon as they are known (before the answer).
  onSources?: (sources: AskSource[], semantic: boolean) => void;
  onText?: (piece: string, text: string) => void;
};
function decodeSources(header: string | null): AskSource[] {
  if (!header) return [];
  try {
    const bytes = Uint8Array.from(atob(header), (c) => c.charCodeAt(0));
    const list: z.JSONType = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(list)) return [];
    return list.filter((s): s is AskSource => z.util.isObject(s) && z.util.getParsedType(s.n) === "number" && z.util.getParsedType(s.pageId) === "string" && z.util.getParsedType(s.title) === "string");
  } catch {
    return [];
  }
}
// `page`: whether the open page went along in full or cut to fit the model.
export async function askAi({ signal, onText, onSources, ...body }: AskOptions): Promise<{ text: string; sources: AskSource[]; page: "full" | "truncated" | null }> {
  let sources: AskSource[] = [];
  let page: "full" | "truncated" | null = null;
  const text = await streamAiFrom("/api/ai/ask", body, {
    signal,
    onText,
    onResponse: (response) => {
      sources = decodeSources(response.headers.get("X-Flowplan-Sources"));
      const included = response.headers.get("X-Flowplan-Page");
      page = included === "full" || included === "truncated" ? included : null;
      onSources?.(sources, response.headers.get("X-Flowplan-Semantic") === "1");
    },
  });
  return { text, sources, page };
}

// The conversation about the open page as suggested changes in it (#135,
// POST /api/ai/ask/suggest): how many the model proposed, how many are in
// the page now and how many could not be applied.
const text = z.string();
const optionalText = text.optional();
const resultFields = { index: z.number(), ok: z.boolean(), error: optionalText };
const stepFields = { ...resultFields, tool: text, pageId: optionalText, rowId: optionalText, title: optionalText };
const actionPreview = z.object({
  index: z.number(), tool: text, action: actionSchema.nullable(), ok: z.boolean(), problem: optionalText,
  view: z.object({
    target: text, title: optionalText, markdown: optionalText,
    tasks: z.array(z.object({ text, assignee: optionalText, due: optionalText })).optional(),
    cells: z.array(z.object({ name: text, value: text })).optional(),
  }),
});
const actionResult = z.object({
  ...stepFields,
  meetingId: optionalText,
  undo: z.discriminatedUnion("action", [
    z.object({ action: z.literal("page.delete"), pageId: text }),
    z.object({ action: z.literal("row.delete"), pageId: text, rowId: text }),
    z.object({ action: z.literal("scheduling.cancel"), meetingId: text }),
  ]).optional(),
});
const flashcardSuggestions = z.object({
  cards: z.array(z.object({
    id: text, type: z.enum(AI_CARD_TYPES), front: text, back: text, hint: optionalText, choices: z.array(text).optional(),
    tags: z.array(text).optional(), source: optionalText, duplicate: z.boolean().optional(), yesNo: z.boolean().optional(),
  })),
  parts: z.number(), chars: z.number(), tokens: z.number(), title: text, deck: z.object({ id: text, title: text }).nullable(),
});
const titleSuggestions = z.object({
  titles: z.array(text).optional(),
  device: z.object({ instructions: text, prompt: text, temperature: z.number(), maxTokens: z.number(), schema: z.record(text, z.unknown()).optional() }).optional(),
});

export type PageSuggestResult = { proposed: number; applied: number; failed: number; reasons: string[] };
export async function suggestPageChanges(body: { workspaceId: string; pageId: string; history: { role: "user" | "assistant"; content: string }[] }, signal?: AbortSignal) {
  return postJson(z.object({ proposed: z.number(), applied: z.number(), failed: z.number(), reasons: z.array(text) }), "/api/ai/ask/suggest", body, signal);
}

// Plain page titles of an answer → the pages they name (#134,
// modules/ai/title-links.ts).
export async function resolveTitleLinks(pageId: string, titles: string[], signal?: AbortSignal): Promise<ResolvedTitle[]> {
  if (!titles.length) return [];
  return (await postJson(z.object({ resolved: z.array(z.object({ text, pageId: text, title: text })).optional() }), "/api/ai/links/resolve", { pageId, titles }, signal)).resolved || [];
}

// An answer split into text and citations: "… [1][2]" → parts with numbers
// that exist among the sources (others stay text).
export function citationParts(text: string, sources: AskSource[]): ({ text: string } | { cite: number })[] {
  const parts: ({ text: string } | { cite: number })[] = [];
  let last = 0;
  for (const match of text.matchAll(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g)) {
    const numbers = match[1].split(",").map((n) => Number(n.trim()));
    if (!numbers.every((n) => sources.some((s) => s.n === n))) continue;
    if (match.index! > last) parts.push({ text: text.slice(last, match.index) });
    for (const n of numbers) parts.push({ cite: n });
    last = match.index! + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

// The chips under an answer (#180): the sources the answer cites stay in
// view, the others go behind a toggle; an answer that cites none shows the
// first few. Both keep the order (and so the [n] numbers) of the sources.
export const SOURCES_SHOWN = 3;
export function splitSources(text: string, sources: AskSource[]) {
  if (sources.length <= SOURCES_SHOWN) return { shown: sources, hidden: [] };
  const cited = new Set(citationParts(text, sources).flatMap((p) => ("cite" in p ? [p.cite] : [])));
  const visible = cited.size ? (s: AskSource) => cited.has(s.n) : (_: AskSource, i: number) => i < SOURCES_SHOWN;
  return { shown: sources.filter(visible), hidden: sources.filter((s, i) => !visible(s, i)) };
}

// ---- Handwriting → text: modules/ui/ai-request.ts ----

// ---- AI actions (POST /api/ai/actions/{propose,run}, modules/ai/actions.ts) ----

export type { ActionPreview, ActionResult } from "./actions";
import { actionSchema } from "./action-schema";

export type ProposeActionsOptions = {
  workspaceId: string;
  instruction: string;
  context?: string;
  pageId?: string | null;
  sources?: { pageId: string; rowId?: string | null }[];
  mode?: "general" | "transcript";
  signal?: AbortSignal;
};
// The model's proposal, checked by the server: nothing is written yet.
export async function proposeAiActions({ signal, ...body }: ProposeActionsOptions) {
  const local = new Date();
  const today = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
  const answer = await postJson(z.object({ actions: z.array(actionPreview), databases: z.array(databaseNote).optional() }), "/api/ai/actions/propose", { ...body, today }, signal);
  return { actions: answer.actions, databases: answer.databases || [] };
}
// Runs the confirmed actions (checked again on the server).
export async function runAiActions(workspaceId: string, actions: unknown[]) {
  return (await postJson(z.object({ results: z.array(actionResult) }), "/api/ai/actions/run", { workspaceId, actions })).results;
}

// ---- Results (POST /api/ai/results/{propose,run}, modules/ai/results.ts, #1317) ----

export type { ResultsProposal, ResultRunItem, ResultSourceInput } from "./results";
import type { ResultsProposal, ResultRunItem, ResultSourceInput } from "./results";
import { RESULT_TYPES } from "./results-core";
const resultType = z.enum(RESULT_TYPES);
const resultTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("summary") }),
  z.object({ kind: z.literal("page"), pageId: text }),
  z.object({ kind: z.literal("database"), databaseId: text, fields: z.record(text, text) }),
]).nullable();
const namedMember = z.object({ id: text, name: text });
const proposalAnswer = z.object({
  source: z.object({ key: text, kind: z.enum(["meeting", "recording", "page"]), title: text, date: text, pageId: text, meetingId: optionalText, summarized: z.boolean(), pendingAssignees: z.boolean() }),
  items: z.array(z.looseObject({ id: text, type: resultType, text })),
  targets: z.object({ tasks: resultTarget, decisions: resultTarget }),
  remembered: z.object({ tasks: z.boolean(), decisions: z.boolean() }),
  catalog: z.object({
    spaces: z.array(namedMember), members: z.array(namedMember),
    currentPage: z.object({ id: text, title: text }).nullable(),
    records: z.array(z.object({ databaseId: text, recordId: text, title: text, database: text })),
    databases: z.array(z.object({ id: text, title: text, fields: z.array(z.object({ id: text, name: text, type: text, options: z.array(text).optional() })) })),
  }),
  spaceId: text.nullable(), types: z.array(resultType), prepared: z.number().optional(),
});
const resultsProposal = z.custom<ResultsProposal>((value) => proposalAnswer.safeParse(value).success);
const resultRunItem: z.ZodType<ResultRunItem> = z.object({
  id: text, type: resultType, ok: z.boolean(), error: optionalText, pageId: optionalText,
  rowId: optionalText, title: optionalText, undo: actionResult.shape.undo,
});
const localDay = () => {
  const local = new Date();
  return `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
};
// The suggestions of a source (or the ones prepared after processing): nothing is written yet.
export async function proposeAiResults(workspaceId: string, source: ResultSourceInput, options: { fresh?: boolean; signal?: AbortSignal } = {}) {
  return await postJson(resultsProposal, "/api/ai/results/propose", { workspaceId, source, today: localDay(), ...(!!options.fresh && { fresh: true }) }, options.signal);
}
// Writes the accepted (and edited) results, checked again on the server.
export async function runAiResults(body: Record<string, unknown>) {
  return await postJson(z.object({ results: z.array(resultRunItem), told: z.number() }), "/api/ai/results/run", {
    ...body,
    today: localDay(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  });
}

// Flashcards (modules/ai/flashcards.ts): suggestions to review, nothing added yet.
export async function proposeAiFlashcards(body: Omit<ProposeCardsInput, "source"> & { source: ProposeCardsInput["source"] | null }, signal?: AbortSignal) {
  return await postJson(flashcardSuggestions, "/api/ai/flashcards/propose", body, signal);
}
// Adds the confirmed cards (checked again on the server).
export async function addAiFlashcards(body: z.input<typeof addCardsInput>) {
  return await postJson(z.object({ deckId: text, title: text, added: z.number() }), "/api/ai/flashcards/add", body);
}

// ---- Plans (#462, POST /api/ai/plan{,/run,/undo}, modules/ai/plan.ts) ----

export type { PlanEvent, PlanOutcome, PlanPreview, PlanReadItem, PlanStepResult, PlanUndoResult } from "./plan-shared";
import { undoSchema, type PlanEvent, type PlanOutcome, type PlanUndo } from "./plan-shared";

export type PlanAiOptions = {
  workspaceId: string;
  instruction: string;
  history: { role: "user" | "assistant"; content: string }[];
  pageId?: string | null;
  signal?: AbortSignal;
  // Progress while the AI reads ("liest „Projektübersicht“ …").
  onEvent?: (event: PlanEvent) => void;
};
// An instruction read and planned: the outcome (a checked plan, or "this is
// a question") – nothing is written.
export async function planAi({ signal, onEvent, ...body }: PlanAiOptions): Promise<PlanOutcome> {
  const local = new Date();
  const today = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
  const response = await fetch("/api/ai/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, today }), signal });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    throw new AiRequestError(serverMessage(data?.error || "Die KI-Anfrage ist fehlgeschlagen."), response.status);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let outcome: PlanOutcome | null = null;
  const line = (text: string) => {
    if (!text.trim()) return;
    let event: PlanEvent;
    try {
      event = JSON.parse(text);
    } catch {
      return;
    }
    if (event.type === "error") throw new AiRequestError(serverMessage(event.error), 502);
    if (event.type === "outcome") outcome = event.outcome;
    else onEvent?.(event);
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      lines.forEach(line);
    }
    line(buffer);
  } finally {
    reader.releaseLock();
  }
  if (!outcome) throw new AiRequestError(serverMessage("Die KI-Anfrage ist fehlgeschlagen."), 502);
  return outcome;
}
// Undo input limits apply when requesting an undo. A committed step can return
// more block IDs or older property values than a new request accepts.
const returnedUndo = z.custom<PlanUndo>((value) => {
  const kind = z.object({ kind: z.string() }).safeParse(value).data?.kind;
  return undoSchema.options.some((option) => option.shape.kind.value === kind);
});
export const planRunAnswer = z.object({
  results: z.array(z.object({ ...stepFields, skipped: z.boolean().optional(), undo: returnedUndo.optional() })),
});

// Runs the chosen steps (each checked again on the server).
export async function runAiPlan(workspaceId: string, steps: { index: number; step: unknown }[]) {
  return (await postJson(planRunAnswer, "/api/ai/plan/run", { workspaceId, steps })).results;
}
// "Alles rückgängig": what the run returned, newest first on the server.
export async function undoAiPlan(workspaceId: string, undo: { index: number; undo: PlanUndo }[]) {
  return (await postJson(z.object({ results: z.array(z.object(resultFields)) }), "/api/ai/plan/undo", { workspaceId, undo })).results;
}

// ---- Titles (#805, POST /api/ai/titles, modules/ai/titles.ts) ----

// Up to three titles from the instance's AI – or, with device: true, the
// prompt for Apple's model in the apps. Nothing is renamed.
// The feature assistant's free text (#838, modules/ai/feature-suggest.ts) is
// asked for by modules/feature-modules/ui/feature-suggest-client.ts.
export { suggestFeaturesAi } from "@/modules/feature-modules/ui/feature-suggest-client";
export async function suggestTitlesAi(body: { pageId: string; rowId?: string; locale: string; device?: boolean }, signal?: AbortSignal) {
  return await postJson(titleSuggestions, "/api/ai/titles", body, signal);
}
