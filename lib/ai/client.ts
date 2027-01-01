// Browser side of the AI core: is a feature usable, may the AI read this
// page, and streaming an answer from POST /api/ai/run (see lib/ai/index.ts).
import { serverMessage } from "../server-message";
import { moduleShown } from "../feature-modules-client";
import { AI_REASON_TEXT, type AiFeature, type AiReason, type AiStatus } from "./features";
import type { DatabaseNote } from "./database-note";
import type { PictureAnswer, PictureMode, PicturePlace } from "./picture-shared";
import type { ResolvedTitle } from "./title-links";
import { pacedText } from "./paced-text";

export { aiProviderLabel, AI_FEATURES, type AiFeature, type AiStatus } from "./features";

const MARK = "\u001e";

// Whether the feature can be used (boot.ai from the bootstrap) – never with
// the AI switched off in Funktionen (by the person, the workspace or the
// instance, lib/feature-modules.ts): then no AI entry point shows anywhere
// (#1374, tests/ai-off.test.ts).
export const aiUsable = (status: AiStatus | null | undefined, feature: AiFeature) => moduleShown("ai") && !!status?.features[feature]?.ok;
// Whether the AI may read this page (false: show "KI hat keinen Zugriff").
export const aiPageReadable = (status: AiStatus | null | undefined, pageId: string) => !!status?.enabled && !status.excludedPages.includes(pageId);
export const aiReasonText = (reason: AiReason | undefined, t: (de: string, en: string) => string) =>
  reason ? t(AI_REASON_TEXT[reason][0], AI_REASON_TEXT[reason][1]) : "";

export class AiRequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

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
  // Called with what came since the last time and the text so far, a few
  // times a second (lib/ai/paced-text.ts).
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

// The same for the other AI endpoints that answer with a text stream
// (/api/ai/write, /api/ai/summarize). `onResponse` sees the response
// before the text (headers such as X-Flowplan-AI-Included).
export async function streamAiFrom(
  url: string,
  body: Record<string, unknown>,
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
  const shown = onText && pacedText(onText, signal);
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
          shown?.push(piece, text);
        }
        tail += tail ? chunk : MARK + rest;
        continue;
      }
      text += chunk;
      shown?.push(chunk, text);
    }
  } finally {
    reader.releaseLock();
    shown?.end();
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

// ---- Ask the workspace (POST /api/ai/ask, lib/ai/ask.ts) ----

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
    const list = JSON.parse(new TextDecoder().decode(bytes));
    return Array.isArray(list) ? list.filter((s) => s && typeof s.n === "number" && typeof s.pageId === "string" && typeof s.title === "string") : [];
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
export type PageSuggestResult = { proposed: number; applied: number; failed: number; reasons: string[] };
export async function suggestPageChanges(body: { workspaceId: string; pageId: string; history: { role: "user" | "assistant"; content: string }[] }, signal?: AbortSignal) {
  return postJson<PageSuggestResult>("/api/ai/ask/suggest", body, signal);
}

// Plain page titles of an answer → the pages they name (#134,
// lib/ai/title-links.ts).
export async function resolveTitleLinks(pageId: string, titles: string[], signal?: AbortSignal): Promise<ResolvedTitle[]> {
  if (!titles.length) return [];
  return (await postJson<{ resolved: ResolvedTitle[] }>("/api/ai/links/resolve", { pageId, titles }, signal)).resolved || [];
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
export function splitSources(text: string, sources: AskSource[]): { shown: AskSource[]; hidden: AskSource[] } {
  if (sources.length <= SOURCES_SHOWN) return { shown: sources, hidden: [] };
  const cited = new Set(citationParts(text, sources).flatMap((p) => ("cite" in p ? [p.cite] : [])));
  const visible = cited.size ? (s: AskSource) => cited.has(s.n) : (_: AskSource, i: number) => i < SOURCES_SHOWN;
  return { shown: sources.filter(visible), hidden: sources.filter((s, i) => !visible(s, i)) };
}

// ---- Handwriting → text (POST /api/ai/handwriting, lib/ai/handwriting.ts) ----

// The plain text of handwriting in a PNG (base64) of a lasso selection.
export async function recognizeHandwritingAi(body: { pageId: string; image: string }, signal?: AbortSignal) {
  return (await postJson<{ text: string }>("/api/ai/handwriting", body, signal)).text || "";
}

// ---- Pictures (#1536, POST /api/ai/picture, lib/ai/picture.ts) ----

// The text in a picture (PNG or JPEG, base64), or the answer to a prompt about it.
export async function askPictureAi(body: { pageId: string; rowId?: string; image: string; mode: PictureMode; prompt?: string; place: PicturePlace }, signal?: AbortSignal) {
  return await postJson<PictureAnswer>("/api/ai/picture", body, signal);
}

// ---- AI actions (POST /api/ai/actions/{propose,run}, lib/ai/actions.ts) ----

export type { ActionPreview, ActionResult } from "./actions";
import type { ActionPreview, ActionResult } from "./actions";

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new AiRequestError(serverMessage(data?.error || "Die KI-Anfrage ist fehlgeschlagen."), response.status);
  return data as T;
}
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
  const answer = await postJson<{ actions: ActionPreview[]; databases?: DatabaseNote[] }>("/api/ai/actions/propose", { ...body, today }, signal);
  return { actions: answer.actions, databases: answer.databases || [] };
}
// Runs the confirmed actions (checked again on the server).
export async function runAiActions(workspaceId: string, actions: unknown[]) {
  return (await postJson<{ results: ActionResult[] }>("/api/ai/actions/run", { workspaceId, actions })).results;
}

// ---- Results (POST /api/ai/results/{propose,run}, lib/ai/results.ts, #1317) ----

export type { ResultsProposal, ResultRunItem, ResultSourceInput } from "./results";
import type { ResultsProposal, ResultRunItem, ResultSourceInput } from "./results";
const localDay = () => {
  const local = new Date();
  return `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
};
// The suggestions of a source (or the ones prepared after processing): nothing is written yet.
export async function proposeAiResults(workspaceId: string, source: ResultSourceInput, options: { fresh?: boolean; signal?: AbortSignal } = {}) {
  return await postJson<ResultsProposal>("/api/ai/results/propose", { workspaceId, source, today: localDay(), ...(options.fresh ? { fresh: true } : {}) }, options.signal);
}
// Writes the accepted (and edited) results, checked again on the server.
export async function runAiResults(body: Record<string, unknown>) {
  return await postJson<{ results: ResultRunItem[]; told: number }>("/api/ai/results/run", {
    ...body,
    today: localDay(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  });
}

// Flashcards (lib/ai/flashcards.ts): suggestions to review, nothing added yet.
export async function proposeAiFlashcards(body: Record<string, unknown>, signal?: AbortSignal) {
  return await postJson<import("./flashcards-shared").ProposeCardsResult>("/api/ai/flashcards/propose", body, signal);
}
// Adds the confirmed cards (checked again on the server).
export async function addAiFlashcards(body: Record<string, unknown>) {
  return await postJson<{ deckId: string; title: string; added: number }>("/api/ai/flashcards/add", body);
}

// ---- Plans (#462, POST /api/ai/plan{,/run,/undo}, lib/ai/plan.ts) ----

export type { PlanEvent, PlanOutcome, PlanPreview, PlanReadItem, PlanStepResult, PlanUndoResult } from "./plan-shared";
import type { PlanEvent, PlanOutcome, PlanStepResult, PlanUndo, PlanUndoResult } from "./plan-shared";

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
// Runs the chosen steps (each checked again on the server).
export async function runAiPlan(workspaceId: string, steps: { index: number; step: unknown }[]) {
  return (await postJson<{ results: PlanStepResult[] }>("/api/ai/plan/run", { workspaceId, steps })).results;
}
// "Alles rückgängig": what the run returned, newest first on the server.
export async function undoAiPlan(workspaceId: string, undo: { index: number; undo: PlanUndo }[]) {
  return (await postJson<{ results: PlanUndoResult[] }>("/api/ai/plan/undo", { workspaceId, undo })).results;
}

// ---- Titles (#805, POST /api/ai/titles, lib/ai/titles.ts) ----

// Up to three titles from the instance's AI – or, with device: true, the
// prompt for Apple's model in the apps. Nothing is renamed.
// The feature assistant's free text (#838, lib/ai/feature-suggest.ts): a
// proposal only, applied by the person with the switches.
export async function suggestFeaturesAi(body: { text: string; locale: string; audience: "person" | "instance"; workspaceId?: string }, signal?: AbortSignal) {
  return await postJson<{ blocks: import("../feature-assistant/apply").AiBlock[] }>("/api/ai/features", body, signal);
}
export async function suggestTitlesAi(body: { pageId: string; rowId?: string; locale: string; device?: boolean }, signal?: AbortSignal) {
  return await postJson<{ titles?: string[]; device?: import("./device-prompts").DevicePrompt }>("/api/ai/titles", body, signal);
}
