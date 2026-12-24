import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { drawnPublicationImage } from "@/modules/publishing/publication-meta";
import { shareImageVersion } from "@/modules/publishing/publication-share-image";
import { serverError } from "@/modules/platform/request-context";
import { ipKey } from "@/modules/calls/tokens";
// Never kept on the way: a page taken off the web, or behind a password
// now, has no image at once.
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

// The drawn preview image of a published page (modules/publishing/publication-share-image.ts).
// The page's own access check runs first, on every request and without the
// visitor's unlock cookie: behind a password there is no image, for nobody.
// `v` only tells messengers apart what they keep; the image is always the
// page as it is now. Limited like the publication's search.
export async function GET(req: Request, { params }: { params: Promise<{ token: string; pageId: string }> }) {
  try {
    const { token, pageId } = await params;
    const address = ipKey(req.headers);
    if ((address && !allow(`share-image:${address}`, 60, 60_000)) || !allow(`share-image:${token.slice(0, 100)}`, 240, 60_000))
      throw new HttpError(429, "Zu viele Anfragen. Bitte warte eine Minute.");
    const image = await drawnPublicationImage(token, pageId);
    if (!image) throw new HttpError(404, "Bild nicht gefunden.");
    const { keptShareImage } = await import("@/modules/publishing/share-image");
    const png = await keptShareImage(shareImageVersion(image), () => image);
    return new Response(new Uint8Array(png), { headers: { ...headers, "Content-Type": "image/png", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : serverError(e);
    return Response.json({ error: e instanceof HttpError ? e.message : "Bild nicht gefunden." }, { status, headers });
  }
}
export const HEAD = GET;
