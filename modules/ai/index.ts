// Flowplan AI core – the contract for AI features.
//
// Everything is off by default. An administrator switches AI on
// (Administration → KI), sets the instance provider (Ollama, an
// OpenAI-compatible server, Anthropic or Google Gemini), decides who may use
// it (everyone / selected people, guests or not), whether people may bring
// their own provider and key, and which features are allowed. Every person
// can turn features off for themselves (Settings → KI) and decide what the
// AI may read.
//
// FEATURE IDS (modules/shared/features.ts): "write" | "summarize" | "titles" | "ask" | "database"
// | "actions" | "whiteboard" | "workflows" | "handwriting" | "images" | "flashcards".
// Add new ones there; administration and settings pick them up.
//
// SERVER
//   resolveAi(user, feature, { workspaceId })
//     → { ok: true, config, source: "instance" | "user" } | { ok: false, reason }
//     The ONLY way to get a provider config. Never build an AiConfig yourself.
//   requireAi(user, feature, { workspaceId, pageId?, rowId? })
//     Same, but throws a localized HttpError; with pageId also checks access.
//   aiStream(user, feature, { system, messages, maxTokens, temperature },
//            { workspaceId, pageId?, rowId?, signal }) → AsyncGenerator<string>
//   aiComplete(…same…) → Promise<string>
//   aiStreamResponse(…same…, { signal: req.signal }) → Promise<Response>
//     For your own route: checks, rate limit (modules/platform/action-limits.ts limitAi),
//     size limits (AI_LIMITS), streams plain text, aborts the provider call
//     when the client disconnects.
//   aiJson(user, feature, input, zodSchema, options) → validated JSON
//     (modules/ai/json.ts): asks for JSON, parses robustly, retries once.
//   embedTexts(user, feature, texts, { workspaceId }) → number[][] | null
//     null when the provider (Anthropic) or the configuration has no embeddings.
//   aiStatus(user, workspaceId, visiblePages) → AiStatus (also in the
//     bootstrap as `ai`).
//
// WHAT THE AI MAY READ – mandatory for every feature (modules/ai/access.ts)
//   aiMayRead(user, pageId, rowId?) → boolean
//   aiFilter(user, [{ pageId, rowId? }, …]) → the readable items (batch)
//   aiReadablePages(user, pageIds) → Set<string>
//   requireAiRead(user, pageId, rowId?) → throws 403 "Diese Seite ist für die KI gesperrt."
//   Check BEFORE any content goes into a prompt: the current page (write,
//   summarize – also for a text selection), retrieval/search results (ask),
//   records (database). Never readable: pages the person cannot read,
//   private records hidden from them, trashed pages, journals with a PIN
//   (even unlocked), pages/spaces a manager marked "Für KI gesperrt", and
//   what the person excluded (rules per workspace, space, page, database;
//   inherited downwards; the closest rule wins, exclusion beats inclusion;
//   scope "selected" = only what is included).
//
// HTTP
//   POST /api/ai/run   { feature, workspaceId, pageId?, rowId?, system?,
//                        messages: [{ role: "user"|"assistant", content }],
//                        maxTokens?, temperature? }
//     → 200 text/plain stream; errors before the first piece as JSON
//       { error } with status 4xx/5xx; a late error appends U+001E and
//       JSON { error } (use streamAi from modules/ai/client.ts).
//     Session + origin check (CSRF); API tokens and demo are refused.
//     Pass pageId/rowId whenever the prompt contains that page's content.
//   GET  /api/ai/access?page=…&row=…  → { readable, reason }
//   POST /api/ai/write      { pageId, rowId?, action, text?, instruction?,
//                             tone?, language?, context?, locale }
//     The writing assistant (modules/ai/write.ts): prompts from modules/ai/prompts.ts,
//     the page context loaded on the server. Same stream as /run.
//   POST /api/ai/summarize  { pageId, rowId?, rowIds?, text?, locale }
//     Summaries of a page, record, database view (rowIds: the view's
//     records in order) or transcript (modules/ai/summarize.ts, map-reduce for
//     long content). Same stream as /run; X-Flowplan-AI-Included/-Total
//     (records), -Parts and -Truncated headers.
//
// CLIENT (modules/ai/client.ts)
//   aiUsable(boot.ai, feature), aiPageReadable(boot.ai, pageId),
//   aiProviderLabel(boot.ai.provider, t), aiReasonText(reason, t),
//   streamAi({ feature, workspaceId, pageId?, system?, messages, signal?,
//              onText? }) → Promise<string>
//   Show the provider label where people trigger AI ("Ollama · llama3.1
//   (lokal)") and say whether text leaves the server (provider.local).
//
// FEATURES BUILT ON THE CORE
//   ask (modules/ai/ask.ts, POST /api/ai/ask): retrieval over the full-text index
//     and – optional – the semantic index (modules/ai/semantic.ts), every
//     candidate through aiFilter, passages chunked and ranked
//     (modules/shared/chunks.ts), numbered sources in the X-Flowplan-Sources header.
//     Client: askAi, citationParts. Conversations stay in the browser.
//     With { page: { pageId } } ("Diese Seite", #135) the open page goes
//     along in full as source 1 (X-Flowplan-Page: full | truncated).
//   journal days (modules/ai/journal-completed.ts, #273): wherever a day goes
//     along through aiPageMarkdown / aiPageParts (Ask "Diese Seite", the
//     writing assistant's context, page and journal summaries), its list
//     "An diesem Tag erledigt" comes at the end – as the reader sees it,
//     through aiFilter, at most 200 items. The client sends `zone` (the
//     browser's time zone) with every stream request (streamAiFrom).
//   POST /api/ai/ask/suggest { workspaceId, pageId, history } – the
//     conversation as suggested changes in the open page (modules/ai/page-edit.ts,
//     modules/ai/page-edits.ts): numbered blocks in, edit tags out, applied as
//     suggestion marks; edit rights required → { proposed, applied, failed }.
//   POST /api/ai/links/resolve { pageId, titles } – plain titles of a
//     writing-assistant answer → the one readable page each names (#134,
//     modules/ai/title-links.ts).
//   semantic index (modules/ai/semantic.ts): the only background use of a
//     provider – the INSTANCE provider's embedding model, only when an
//     administrator switched on semantic search. Never embeds PIN journals,
//     pages/spaces closed to the AI or the trash; personal rules apply at
//     query time. Queries embed with it only for people whose "ask" resolves
//     to the instance provider.
//   database (modules/ai/database-fields.ts, modules/ai/database.ts): AI properties,
//     "Mit KI ausfüllen", databases from a description (JSON answers through
//     aiJson in modules/ai/json.ts: parsed robustly, validated, one retry).
//     POST /api/ai/database/{cell,queue,propose}, GET /api/ai/database/status.
//
//   handwriting (modules/ai/handwriting.ts, POST /api/ai/handwriting { pageId,
//     image }): a PNG of a lasso selection → its plain text, shown to edit
//     before anything is placed. Sends a picture (ChatMessage.images,
//     modules/ai/providers.ts – the model needs vision).
//   images (#1536, modules/ai/picture.ts, POST /api/ai/picture { pageId, rowId?,
//     image, mode, prompt?, place }): an image of a document, a lasso or
//     whiteboard selection as the browser shows it → its text, or the answer
//     to a free prompt as text or a Mermaid diagram; inserted by the browser
//     after confirmation (modules/editor-kit/ui/ai-picture.tsx).
//   actions (modules/ai/actions.ts, POST /api/ai/actions/{propose,run}): the
//     model proposes pages, tasks, text and records as JSON tool calls; the
//     server checks them as the person and shows a preview; only confirmed
//     actions run (checked again, via command(), audited as "ai.action").
//   plans (#462, modules/ai/plan-read.ts, modules/ai/plan.ts, POST /api/ai/plan,
//     /plan/run, /plan/undo; feature "actions"): an instruction in "Ask"
//     – the model reads read-only for a few rounds (JSON protocol, handles
//     instead of ids), then proposes steps; checked as the person, run in
//     order after confirmation (audited "ai.plan"), undone as a whole.
//   ask across workspaces (scope { kind: "all" }), related pages by meaning
//     (semanticNeighbours, modules/documents/related-pages.ts – no provider call) and the
//     AI summary of the weekly digest (modules/notifications/weekly-digest.ts, "summarize").
//
// ON THE DEVICE (modules/ai/device.ts, modules/ai/device-prompts.ts): Apple's model
//   in the Flowplan apps – window.FlowplanApp.ai (iPhone, iPad) and
//   window.FlowplanDesktop.ai (Mac), one contract. Optional: the
//   administration's switch (instance setting `device`, FLOWPLAN_AI_DEVICE),
//   independent of the master switch, and each person's mode ("prefer" |
//   "fallback" | "off"); the feature switches, the policy, guests and the
//   pages closed to the AI apply (deviceGate in resolve.ts → AiStatus.device,
//   aiDeviceExcludedPages in access.ts – end-to-end encrypted spaces are open
//   to it). Light features only ("write", "summarize" of an open page or a
//   voice note); aiRoute decides device / server / hidden per action,
//   runRouted lets the server take over where the person may use it – never
//   for encrypted pages. Nothing of it reaches this server.
//
// KEYS are sealed (modules/platform/secrets.ts), write-only and never returned by any
// view, export, log or error (modules/platform/redact.ts). Features never see them
// except inside the AiConfig they pass straight to modules/ai/providers.ts.
import type { Identity } from "@/modules/shared/types";
import type { AiFeature } from "@/modules/shared/features";
import { embed } from "./providers";
import { requireAi, type AiRunOptions } from "./run";
import { limitAi } from "@/modules/platform/action-limits";

export * from "@/modules/shared/features";
export { resolveAi, aiStatus, isLocalProvider, type AiResolution } from "./resolve";
export { aiMayRead, aiFilter, aiReadablePages, requireAiRead, aiPageAccess, AI_BLOCKED_MESSAGE, type AiTarget } from "./access";
export { aiStream, aiComplete, aiStreamResponse, requireAi, AI_LIMITS, type AiRunInput, type AiRunOptions } from "./run";
export type { AiConfig, ChatMessage, ChatInput } from "./providers";
export { redactSecrets } from "@/modules/platform/redact";
export { aiJson, extractJson } from "./json";

// Vectors for the texts with the person's provider (rate-limited like a
// prompt), or null without embedding support.
export async function embedTexts(user: Identity, feature: AiFeature, texts: string[], options: AiRunOptions = {}) {
  const resolved = await requireAi(user, feature, options);
  limitAi(user.id);
  return embed(resolved.config, texts, options.signal);
}
