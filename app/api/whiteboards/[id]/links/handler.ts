// Link cards on whiteboards (#455): the preview of an address someone adds
// to the board, with its picture and icon (or a video's still picture)
// fetched once by the server and stored as files of the board
// (modules/whiteboards/link-pictures.ts) – nobody viewing the board loads anything from the
// other site. Browser sessions only, for people who may edit the board;
// demo accounts may not make the server fetch other sites (as GET
// /api/embed). Changes also need the origin check.
//   POST {url}   → {kind: "card", url, title, site, description?, image?, icon?}
//                  or {kind: "player", src, provider, image?}
import { readTextLimited } from "@/modules/platform/request-body";
import { requireModule } from "@/modules/feature-modules/instance-modules";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, sessionIdentityFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { previewForBoard } from "@/modules/whiteboards/link-pictures";

type Context = { params: Promise<{ id: string }> };

function error(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
  );
}

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    if (req.headers.get("authorization")) throw new HttpError(403, "Nur im Browser verfügbar.");
    const user = await sessionIdentityFromRequest(req);
    if (!user) throw new HttpError(401, "Bitte melde dich an.");
    if (user.twoFactorSetup) throw new HttpError(403, "Bitte richte zuerst die Zwei-Faktor-Anmeldung ein.");
    await requireModule("whiteboards");
    const pageId = z.uuid().parse((await params).id);
    const text = await readTextLimited(req, 4096);
    let raw: unknown;
    try {
      raw = JSON.parse(text || "{}");
    } catch {
      throw new HttpError(400, "Ungültige Eingabe.");
    }
    const body = z.object({ url: z.string().min(8).max(2000) }).strict().parse(raw);
    return Response.json(await previewForBoard(user, pageId, body.url), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return error(e);
  }
});
