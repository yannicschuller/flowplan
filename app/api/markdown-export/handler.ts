import { serverError } from "@/lib/request-context";
import { z } from "zod";
import { requireUser, checkOrigin, HttpError } from "@/lib/auth";
import { exportMarkdown } from "@/lib/markdown-export";
import { withRequestLocale } from "@/lib/content-locale";
import { trackJob } from "@/lib/background-jobs";
import { attachment, startedExport } from "@/lib/export-route";
import type { PoolJobOptions } from "@/lib/worker-pool";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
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
    const work = async (job: PoolJobOptions) => {
      const result = await trackJob(user, "export", "Markdown", () => exportMarkdown(user, chosen, job));
      return attachment(result.bytes, result.name, result.mime, result.name.endsWith(".zip") ? "zip" : "md");
    };
    // The web app's large exports: a job, its file fetched afterwards.
    if (new URL(req.url).searchParams.get("background") === "1") return await startedExport(user, "Markdown", work);
    return await work({ owner: user.id, signal: req.signal });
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
