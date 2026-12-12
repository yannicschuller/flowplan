import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { requireUser, checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { exportMarkdown } from "@/modules/import-export/markdown-export";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { trackJob } from "@/modules/platform/background-jobs";
const options = z
  .object({
    pageId: z.string().uuid().optional(),
    // A whole space as one ZIP, everything the person may read (#33).
    spaceId: z.string().uuid().optional(),
    format: z.enum(["markdown", "zip"]),
    includeSubpages: z.boolean().default(false),
    rowId: z.string().uuid().optional(),
    history: z.boolean().default(false),
  })
  .strict()
  .refine((o) => !!o.pageId !== !!o.spaceId);
// Labels, README and frontmatter keys follow the reader's language. Exporting
// only reads, so personal API tokens with read access may use it (e.g. a
// cron job that commits the export to Git); see the API documentation.
export const POST = withRequestLocale(exportPost);
async function exportPost(req: Request) {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    if (!req.body) throw new HttpError(400, "Exportoptionen fehlen.");
    const reader = req.body.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 16000) {
          await reader.cancel();
          throw new HttpError(413, "Exportanfrage zu groß.");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const chosen = { ...options.parse(JSON.parse(Buffer.concat(chunks).toString("utf8"))), queryResults: true, pageBlocks: true };
    const result = await trackJob(user, "export", "Markdown", () => exportMarkdown(user, chosen, { owner: user.id, signal: req.signal }));
    const name = encodeURIComponent(result.name).replace(
      /[!'()*]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
    );
    return new Response(new Uint8Array(result.bytes), {
      headers: {
        "Content-Type": result.mime,
        "Content-Disposition": `attachment; filename="flowplan.${result.name.endsWith(".zip") ? "zip" : "md"}"; filename*=UTF-8''${name}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (
      !(error instanceof HttpError) &&
      !(error instanceof z.ZodError) &&
      !(error instanceof SyntaxError)
    )
      console.error(error);
    return Response.json(
      {
        error:
          error instanceof HttpError
            ? error.message
            : error instanceof z.ZodError || error instanceof SyntaxError
              ? "Ungültige Exportoptionen."
              : "Export konnte nicht erstellt werden.",
      },
      {
        status:
          error instanceof HttpError
            ? error.status
            : error instanceof z.ZodError || error instanceof SyntaxError
              ? 400
              : serverError(error),
      },
    );
  }
}
