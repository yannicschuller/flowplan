// The writing assistant ("write"): improve, rephrase, shorten, expand,
// simplify, change the tone, translate, turn into a list or table, a free
// instruction for a selection, or a free prompt at the caret (/ki) with the
// page as context. The browser sends the choice and the selected text; the
// prompt is built here (modules/ai/prompts.ts) and the page context loaded here.
// With "links" asked for (and the feature usable), relevant existing pages
// are offered to the model under handles (modules/ai/link-candidates.ts); the
// handles and their pages go to the browser in X-Flowplan-Links, which turns
// them into page links (modules/ai/links.ts). A request for a list of pages also
// sends the titles of further matching pages; list items naming a page
// exactly are linked afterwards (modules/ai/title-links.ts, POST
// /api/ai/links/resolve).
import { DEFAULT_LOCALE, offeredOr } from "@/modules/i18n/i18n";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import type { Identity } from "@/modules/shared/types";
import { aiPageParts } from "./content";
import { databaseContext, databaseNotes } from "./database-context";
import { DATABASES_HEADER, encodeDatabaseNotes } from "./database-note";
import { asksForPageList, encodeLinkTargets, findLinkCandidates } from "./link-candidates";
import { LINKS_HEADER } from "./links";
import { WRITE_ACTION_IDS, WRITE_LANGUAGES, WRITE_TONES, writePrompt } from "./prompts";
import { localModel } from "./resolve";
import { aiStreamResponse, requireAi } from "./run";

export const WRITE_LIMITS = {
  // Selected text.
  maxText: 40_000,
  maxInstruction: 4_000,
  // The page as context: smaller for models on the own server.
  contextChars: { local: 8_000, remote: 40_000 },
} as const;

const input = z.object({
  pageId: z.uuid(),
  rowId: z.uuid().optional(),
  action: z.enum(WRITE_ACTION_IDS),
  text: z.string().max(WRITE_LIMITS.maxText).optional(),
  instruction: z.string().max(WRITE_LIMITS.maxInstruction).optional(),
  tone: z.enum(WRITE_TONES.map((t) => t[0])).optional(),
  language: z.enum(WRITE_LANGUAGES.map((l) => l[0])).optional(),
  // The page as context (the free prompt).
  context: z.boolean().optional(),
  // Link relevant existing pages in the answer.
  links: z.boolean().optional(),
  // A quick capture (#172): its shorthand (#tag @person !priority dates)
  // stays as typed (modules/ai/prompts.ts CAPTURE_RULES).
  capture: z.boolean().optional(),
  locale: z.enum(["de", "en", "fr", "pl", "pt", "zh", "ru", "es", "hi", "ja"]).default(DEFAULT_LOCALE).transform(offeredOr),
  // The reader's time zone: which day "An diesem Tag erledigt" covers (#273).
  zone: z.string().max(100).optional(),
});

// POST /api/ai/write → the answer as a text stream (modules/ai/run.ts).
export async function aiWriteResponse(user: Identity, raw: Parameters<typeof input.parse>[0], signal: AbortSignal): Promise<Response> {
  const b = input.parse(raw);
  if (b.action !== "prompt" && !b.text?.trim()) throw new HttpError(400, "Bitte zuerst Text auswählen.");
  if ((b.action === "custom" || b.action === "prompt") && !b.instruction?.trim())
    throw new HttpError(400, "Bitte beschreiben, was die KI tun soll.");
  const page = await requirePage(user, b.pageId);
  if (b.rowId) await requireRow(user, b.pageId, b.rowId);
  const options = { workspaceId: page.workspace_id, pageId: page.id, rowId: b.rowId, signal };
  // The selection is page content too: refused when the AI may not read it.
  const resolved = await requireAi(user, "write", options);
  const local = localModel(resolved.config);
  let context: { title: string; markdown: string } | null = null;
  if (b.context && b.action === "prompt") {
    const limit = local ? WRITE_LIMITS.contextChars.local : WRITE_LIMITS.contextChars.remote;
    // A journal day's completed list (#273) stays whole: the document is cut.
    const { body, completed } = await aiPageParts(user, page, b.rowId, { zone: b.zone, maxChars: Math.floor(limit / 2) });
    const room = limit - (completed ? completed.length + 2 : 0);
    context = { title: page.title, markdown: [body.length > room ? body.slice(0, room) + "\n\n[…]" : body, completed].filter(Boolean).join("\n\n") };
  }
  // Records of databases the instruction names or links (#80) – within the
  // same budget as the page context. Links in the open page count when the
  // page goes along as context and the instruction speaks of a table.
  const data =
    b.action === "prompt" || b.action === "custom"
      ? (await databaseContext(user, {
          workspaceId: page.workspace_id,
          instruction: b.instruction || "",
          texts: [b.text],
          document: b.context && b.action === "prompt" ? (await storedHtml(page.id, b.rowId)) : null,
          maxChars: local ? WRITE_LIMITS.contextChars.local : WRITE_LIMITS.contextChars.remote,
        }))
      : [];
  // Pages to link: found with the instruction, the selection and the page's title.
  const links = b.links
    ? await findLinkCandidates(user, {
        workspaceId: page.workspace_id,
        pageId: page.id,
        query: [b.instruction, b.text, page.title].filter(Boolean).join("\n"),
        local,
        // "Liste alle Seiten zu …": titles of further pages go along (#134).
        list: (b.action === "prompt" || b.action === "custom") && asksForPageList(b.instruction || ""),
        semantic: resolved.source === "instance",
        signal,
      })
    : null;
  const response = await aiStreamResponse(
    user,
    "write",
    writePrompt({
      action: b.action,
      text: b.text,
      instruction: b.instruction,
      tone: b.tone,
      language: b.language,
      page: context,
      locale: b.locale,
      links: links?.prompt,
      index: links?.index,
      databases: data.length ? data.map((d) => d.block).join("\n\n") : null,
      capture: b.capture,
    }),
    options,
  );
  if (links?.targets.length) response.headers.set(LINKS_HEADER, encodeLinkTargets(links.targets));
  if (data.length) response.headers.set(DATABASES_HEADER, encodeDatabaseNotes(databaseNotes(data)));
  return response;
}

// The open page's or record's stored document (its links to databases).
async function storedHtml(pageId: string, rowId?: string) {
  return rowId
    ? (await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, rowId)).limit(1))[0]?.html || null
    : (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, pageId)).limit(1))[0]?.html || null;
}
