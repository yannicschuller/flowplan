import { z } from "zod";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { exportNativePdf, type NativePdfSelection } from "@/modules/import-export/export-native-pdf";
import { exportTemplatePdf } from "@/modules/import-export/pdf-template-render";
import { MAX_CHOSEN_ROWS } from "@/modules/import-export/export-content";
import { attachment, exportRoute, jsonBody, selection, uuid } from "@/modules/import-export/export-route";
import { printOptionsFromQuery, printOptionsOf, type PrintOptions } from "@/modules/shared/print-options";
import type { Identity } from "@/modules/shared/types";
import { parsedJson } from "@/modules/shared/json-value";
import type { PoolJobOptions } from "@/modules/platform/worker-pool";
import { trackJob } from "@/modules/platform/background-jobs";
// "PDF herunterladen" (#1205): a real PDF file made on the server
// (modules/import-export/export-native-pdf.ts) in the standard layout with the print options
// (`print`, JSON as for /api/export/pdf). Reading only, so personal API
// tokens with read access may use it.
//   GET  ?page=<id>[&children=1] | ?space=<id>   a page (with sub-pages), a space
//        ?page=<database>&row=<id>              one record
//        ?page=<database>&view=<id>[&q=<text>]  the records of a view, filtered,
//                                               sorted and searched on the server
//   POST { pageId, rowIds: [...] , print }       chosen records, in this order
//        (or any of the above as pageId, spaceId, children, rowId, viewId, query)
// `template` (GET) / `templateId` (POST): a PDF template (#1206,
// modules/import-export/pdf-template-render.ts) instead of the standard layout – for a page,
// a record, chosen records or a view; the print options do not apply.
async function pdf(user: Identity, chosen: NativePdfSelection, print: PrintOptions, job: PoolJobOptions, templateId?: string) {
  const result = await trackJob(user, "export", "PDF", () => (templateId ? exportTemplatePdf(user, { ...chosen, templateId }, job) : exportNativePdf(user, chosen, print, job)));
  return attachment(result.bytes, result.name, "application/pdf", "pdf");
}

export const GET = exportRoute(async (user, query, job) => {
  const base = selection(query);
  const row = query.get("row"),
    view = query.get("view");
  if (row && view) throw new HttpError(400, "Entweder einen Eintrag oder eine Ansicht exportieren.");
  return await pdf(
    user,
    {
      ...base,
      rowId: row ? uuid.parse(row) : undefined,
      view: view ? { id: z.string().min(1).max(64).parse(view), query: (query.get("q") || "").slice(0, 200) } : undefined,
    },
    printOptionsFromQuery(query.get("print")),
    job,
    query.get("template") ? uuid.parse(query.get("template")) : undefined,
  );
});

const body = z
  .object({
    pageId: z.string().uuid().optional(),
    spaceId: z.string().uuid().optional(),
    children: z.boolean().default(false),
    rowId: z.string().uuid().optional(),
    rowIds: z.array(z.string().uuid()).min(1).max(MAX_CHOSEN_ROWS).optional(),
    viewId: z.string().min(1).max(64).optional(),
    query: z.string().max(200).optional(),
    print: parsedJson.optional(),
    templateId: z.string().uuid().optional(),
  })
  .strict()
  .refine((o) => !!o.pageId !== !!o.spaceId, { message: "page or space" })
  .refine((o) => [o.rowId, o.rowIds, o.viewId].filter((x) => x !== undefined).length <= 1, { message: "one of row, rows, view" });
const MAX_BODY = 64_000;

export const POST = exportRoute(async (user, _query, job, req) => {
  await checkOrigin(req);
  const o = await jsonBody(req, MAX_BODY, body);
  return await pdf(
    user,
    { pageId: o.pageId, spaceId: o.spaceId, children: o.children, rowId: o.rowId, rowIds: o.rowIds, view: o.viewId ? { id: o.viewId, query: o.query || "" } : undefined },
    printOptionsOf(o.print),
    job,
    o.templateId,
  );
});
