// Related pages of a page or record ("Verwandte Seiten") and, with
// `title`, existing pages or records with a similar title (duplicate hint
// when creating one). Everything as the signed-in person: modules/documents/related-pages.ts.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { relatedPages, similarTitles } from "@/modules/documents/related-pages";

const noStore = { headers: { "Cache-Control": "no-store" } };
const uuid = z.uuid();

export const GET = withRequestLocale(async (req: Request) => {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const title = url.searchParams.get("title");
    if (title !== null) {
      const database = url.searchParams.get("database");
      const exclude = url.searchParams.get("exclude");
      const excludeRow = url.searchParams.get("excludeRow");
      const items = await similarTitles(user, {
        workspaceId: uuid.parse(url.searchParams.get("workspace")),
        title: z.string().max(300).parse(title),
        databaseId: database ? uuid.parse(database) : null,
        excludePageId: exclude ? uuid.parse(exclude) : null,
        excludeRowId: excludeRow ? uuid.parse(excludeRow) : null,
      });
      return Response.json({ items }, noStore);
    }
    const row = url.searchParams.get("row");
    return Response.json(await relatedPages(user, uuid.parse(url.searchParams.get("page")), row ? uuid.parse(row) : null), noStore);
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
