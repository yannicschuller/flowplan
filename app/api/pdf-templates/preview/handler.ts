import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { requireUser, checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { jsonBody } from "@/modules/import-export/export-route";
import { logoSchema, PDF_TEMPLATE_LIMITS } from "@/modules/import-export/pdf-templates";
import { previewTemplate, TemplateError } from "@/modules/import-export/pdf-template-render";
import { allow } from "@/modules/platform/action-limits";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The live preview of a PDF template (#1206): the draft's source with
// sample data, a page or a record (read with the caller's rights). Only for
// those who may change templates in that workspace or database. Answers
// with the PDF, or 422 with the compiler's messages at their lines.
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const input = z
  .object({
    workspaceId: z.uuid().optional(),
    databaseId: z.uuid().nullable().optional(),
    source: z.string().max(PDF_TEMPLATE_LIMITS.source),
    logo: logoSchema.default(""),
    pageId: z.uuid().optional(),
    rowId: z.uuid().optional(),
  })
  .strict();

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    if (!allow(`pdf-preview:${user.id}`, 30, 60_000)) throw new HttpError(429, "Zu viele Anfragen. Bitte kurz warten.");
    const o = await jsonBody(req, PDF_TEMPLATE_LIMITS.source * 2, input);
    const result = await previewTemplate(user, { ...o, databaseId: o.databaseId ?? null }, { owner: user.id, signal: req.signal });
    return new Response(new Uint8Array(result.bytes), { headers: { ...headers, "Content-Type": "application/pdf", "X-Pdf-Pages": String(result.pages) } });
  } catch (error) {
    if (error instanceof TemplateError) return Response.json({ error: error.message, diagnostics: error.diagnostics }, { status: 422, headers });
    if (!(error instanceof HttpError) && !(error instanceof z.ZodError)) console.error(error);
    return Response.json(
      { error: error instanceof HttpError ? error.message : error instanceof z.ZodError ? "Ungültige Eingabe." : "Anfrage konnte nicht verarbeitet werden." },
      { status: error instanceof HttpError ? error.status : error instanceof z.ZodError ? 400 : serverError(error), headers },
    );
  }
});
