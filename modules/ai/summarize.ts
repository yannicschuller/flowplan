// Summaries ("summarize"): a page, a record, the records of a database view
// or the transcript of a voice note. The server loads the content itself
// after the checks; long content is summarised hierarchically (map-reduce):
// parts → part summaries → (merged further while too long) → the final
// summary, which streams.
import { DEFAULT_LOCALE, offeredOr } from "@/modules/i18n/i18n";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import type { Identity } from "@/modules/shared/types";
import { aiDatabaseText, aiPageMarkdown } from "./content";
import { encodeLinkTargets, findLinkCandidates } from "./link-candidates";
import { LINKS_HEADER } from "./links";
import { chunkText, summaryPrompt } from "./prompts";

// Also for the browser (on-device summaries, modules/ai/device.ts): in prompts.ts.
export { chunkText };
import { localModel } from "./resolve";
import { aiComplete, aiStreamResponse, requireAi, type AiRunOptions } from "./run";
import { reduceContent, SUMMARY_LIMITS, type SummaryPlan } from "./summarize-reduce";

// The map-reduce and its limits live in modules/ai/summarize-reduce.ts, so
// a caller that only condenses a text does not import this file; the names
// stay re-exported here for the other callers.
export { reduceContent, SUMMARY_LIMITS, type SummaryPlan };

const input = z.object({
  pageId: z.uuid(),
  rowId: z.uuid().optional(),
  // A database view: its records in order (filters as the person sees them).
  rowIds: z.array(z.uuid()).max(20_000).optional(),
  // A voice note's transcript, to be inserted into this page.
  text: z.string().max(SUMMARY_LIMITS.maxText).optional(),
  // A voice note's summary: link relevant existing pages (modules/ai/links.ts).
  links: z.boolean().optional(),
  locale: z.enum(["de", "en", "fr", "pl", "pt", "zh", "ru", "es", "hi", "ja"]).default(DEFAULT_LOCALE).transform(offeredOr),
  // The reader's time zone: which day "An diesem Tag erledigt" covers (#273).
  zone: z.string().max(100).optional(),
});

// POST /api/ai/summarize → the summary as a text stream (modules/ai/run.ts),
// with X-Flowplan-AI-* headers: records included/asked for, parts.
export async function aiSummaryResponse(user: Identity, raw: Parameters<typeof input.parse>[0], signal: AbortSignal): Promise<Response> {
  const b = input.parse(raw);
  const page = await requirePage(user, b.pageId);
  if (b.rowId) await requireRow(user, b.pageId, b.rowId);
  const options: AiRunOptions = { workspaceId: page.workspace_id, pageId: page.id, rowId: b.rowId, signal };
  // Feature, person, provider and whether the AI may read the page/record.
  const resolved = await requireAi(user, "summarize", options);
  const local = localModel(resolved.config);
  const chunkChars = local ? SUMMARY_LIMITS.chunkChars.local : SUMMARY_LIMITS.chunkChars.remote;
  let plan: SummaryPlan;
  const headers: Record<string, string> = {};
  if (b.text !== undefined) {
    plan = { kind: "transcript", content: b.text, locale: b.locale };
  } else if (b.rowId) {
    plan = { kind: "record", content: await aiPageMarkdown(user, page, b.rowId), locale: b.locale };
  } else if (page.kind === "database") {
    const data = await aiDatabaseText(user, page, b.rowIds, {
      maxRecords: SUMMARY_LIMITS.maxRecords,
      maxChars: chunkChars * SUMMARY_LIMITS.maxChunks,
      documentChars: SUMMARY_LIMITS.recordDocumentChars,
    });
    headers["X-Flowplan-AI-Included"] = String(data.included);
    headers["X-Flowplan-AI-Total"] = String(data.total);
    plan = {
      kind: "database",
      content: data.text,
      title: page.title,
      locale: b.locale,
      note:
        data.included < data.total
          ? `These are ${data.included} of ${data.total} records of the view; the others were left out (limit or not readable for the AI).`
          : `These are all ${data.total} records of the view.`,
    };
  } else {
    plan = { kind: "page", content: await aiPageMarkdown(user, page, null, { zone: b.zone }), title: page.title, locale: b.locale };
  }
  if (!plan.content.trim()) throw new HttpError(400, "Hier steht noch nichts, das sich zusammenfassen ließe.");
  const reduced = await reduceContent(plan, chunkChars, (prompt) => aiComplete(user, "summarize", prompt, options));
  headers["X-Flowplan-AI-Parts"] = String(reduced.parts);
  if (reduced.truncated) headers["X-Flowplan-AI-Truncated"] = "1";
  // Only a voice note's summary goes into the document as text of its own.
  const links =
    b.links && plan.kind === "transcript"
      ? await findLinkCandidates(user, { workspaceId: page.workspace_id, pageId: page.id, query: plan.content, local, semantic: resolved.source === "instance", signal })
      : null;
  if (links?.targets.length) headers[LINKS_HEADER] = encodeLinkTargets(links.targets);
  const response = await aiStreamResponse(
    user,
    "summarize",
    summaryPrompt({ ...plan, content: reduced.content, partial: reduced.partial, language: reduced.language, links: links?.prompt }),
    { ...options, signal },
  );
  for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
  return response;
}
