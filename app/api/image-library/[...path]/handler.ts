// "Bildbibliothek" of the cover dialog (#831, #1128, lib/image-library.ts):
// pictures from Pexels, Pixabay or Openverse, only through this server.
// GET /api/image-library/status                        whether the tab shows
// GET /api/image-library/search?pageId=…&q=…&resultPage=…
// GET /api/image-library/random?pageId=…&q=…           one photo ("Zufällig")
// GET /api/image-library/thumb?pageId=…&src=…          a result's thumbnail
// POST /api/image-library/import { pageId, rowId?, photoId }
// Switched off, or the chosen provider without its key: 404.
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkOrigin, HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { importPhoto, libraryStatus, libraryThumbnail, randomPhoto, searchLibrary } from "@/lib/image-library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "no-store" } };
const failed = (e: unknown) => {
  if (e instanceof z.ZodError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400, ...noStore });
  if (!(e instanceof HttpError)) console.error(e);
  return NextResponse.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: e instanceof HttpError ? e.status : serverError(e), ...noStore },
  );
};
type Context = { params: Promise<{ path: string[] }> };

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const { path } = await params;
    const user = await requireUser();
    const query = new URL(req.url).searchParams;
    const route = path.length === 1 ? path[0] : "";
    if (route === "status") return NextResponse.json(await libraryStatus(user), noStore);
    if (route === "search")
      return NextResponse.json(await searchLibrary(user, { pageId: query.get("pageId") || "", q: query.get("q"), resultPage: query.get("resultPage") }), noStore);
    if (route === "random") return NextResponse.json(await randomPhoto(user, { pageId: query.get("pageId") || "", q: query.get("q") }), noStore);
    if (route === "thumb") {
      const picture = await libraryThumbnail(user, { pageId: query.get("pageId") || "", src: query.get("src") });
      return new Response(new Uint8Array(picture.data), {
        headers: {
          "Content-Type": picture.type,
          "Cache-Control": "private, max-age=86400",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failed(e);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const { path } = await params;
    const user = await requireUser();
    if (path.length === 1 && path[0] === "import") return NextResponse.json(await importPhoto(user, await req.json().catch(() => ({}))), noStore);
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failed(e);
  }
});
