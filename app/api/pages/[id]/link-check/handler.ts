// "Links prüfen" (#1176, modules/api/link-check.ts): whether the links of up to 20
// records in a URL property still work.
//   POST { fieldId, rowIds }   { results: [{ rowId, value, state, … }], later: [rowId] }
// The addresses come from the records. Closing the dialog ends the request,
// and with it the check.
import { readJsonLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { checkRecordLinks } from "@/modules/api/link-check";

type Context = { params: Promise<{ id: string }> };

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    const pageId = z.uuid().parse((await params).id);
    return Response.json(await checkRecordLinks(user, pageId, await readJsonLimited(req, 8_000), { signal: req.signal }), { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
