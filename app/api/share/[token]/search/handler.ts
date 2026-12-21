import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { ipKey } from "@/modules/calls/tokens";
import { serverError } from "@/modules/platform/request-context";
import { withShareRequest } from "@/modules/publishing/share-access";
import { publicationSearch } from "@/modules/publishing/public-site";
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

// The search in a publication's side bar (modules/publishing/public-site.ts): titles and
// text of its published pages only, behind its password and end date.
// Limited per address (a keyed hash, in memory only) and per publication.
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const address = ipKey(req.headers);
    if ((address && !allow(`share-search:${token}:${address}`, 60, 60_000)) || !allow(`share-search:${token}`, 600, 60_000))
      throw new HttpError(429, "Zu viele Anfragen. Bitte warte eine Minute.");
    const q = new URL(req.url).searchParams.get("q");
    return Response.json(await withShareRequest(req, async () => await publicationSearch(token, q)), { headers });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : serverError(e);
    return Response.json({ error: e instanceof HttpError ? e.message : "Anfrage konnte nicht verarbeitet werden." }, { status, headers });
  }
}
