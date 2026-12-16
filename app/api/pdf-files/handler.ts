import { z } from "zod";
import { checkOrigin, refuseReadToken } from "@/modules/auth/auth";
import { exportRoute, jsonBody } from "@/modules/import-export/export-route";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { withIdempotency } from "@/modules/platform/idempotency";
import { checkPdfTarget, makePdf, pdfSelectionChecks, pdfSelectionFields, pdfSelectionOf, storePdf } from "@/modules/import-export/pdf-files";
import { printOptionsOf } from "@/modules/shared/print-options";
import { trackJob } from "@/modules/platform/background-jobs";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// "Save as PDF file" for scripts (#1207, modules/import-export/pdf-files.ts): the PDF of
// POST /api/export/pdf-file (the same selection, print options and
// templates, with the caller's read rights), stored as a file in Flowplan
// instead of downloaded – into a Files property of a record (`saveTo.rowId`,
// `saveTo.fieldId`) or as a file block at the end of a document
// (`saveTo.pageId` alone). Writes, so write tokens only (and the browser
// with its origin); an Idempotency-Key makes a retry store nothing twice.
//   POST { pageId, rowId, …, saveTo: { pageId, rowId?, fieldId?, replace? }, fileName? }
//     → { file: { id, url, name, size, pages }, pageId, rowId, fieldId }
const body = pdfSelectionChecks(
  z
    .object({
      ...pdfSelectionFields,
      saveTo: z
        .object({
          pageId: z.string().uuid(),
          rowId: z.string().uuid().optional(),
          fieldId: z.string().min(1).max(100).optional(),
          replace: z.boolean().default(false),
        })
        .strict(),
      fileName: z.string().max(200).optional(),
    })
    .strict(),
);
const MAX_BODY = 64_000;

export const POST = withRequestLocale(
  withIdempotency(
    exportRoute(async (user, _query, job, req) => {
      await checkOrigin(req);
      refuseReadToken(user);
      const o = body.parse(await jsonBody(req, MAX_BODY));
      const target = { pageId: o.saveTo.pageId, rowId: o.saveTo.rowId ?? null, fieldId: o.saveTo.fieldId ?? null, replace: o.saveTo.replace };
      // The target first: a refusal costs no compiling.
      await checkPdfTarget(user, target);
      const stored = await trackJob(user, "export", "PDF", async () => {
        const pdf = await makePdf(user, { selection: pdfSelectionOf(o), print: printOptionsOf(o.print), templateId: o.templateId }, job);
        return await storePdf(user, pdf, target, o.fileName);
      });
      return Response.json(
        {
          file: { id: stored.id, url: stored.url, name: stored.name, size: stored.size, pages: stored.pages },
          pageId: stored.pageId,
          rowId: stored.rowId,
          fieldId: stored.fieldId,
        },
        { status: 201, headers: { "Cache-Control": "private, no-store" } },
      );
    }),
  ),
);
