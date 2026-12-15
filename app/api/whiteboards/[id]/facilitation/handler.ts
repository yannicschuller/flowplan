// Workshop facilitation on a whiteboard (modules/whiteboards/whiteboard-facilitation.ts):
// private mode, planning poker and "Alle zu mir holen". Browser sessions
// only – API tokens are refused; changes also need the origin check.
import { readTextLimited } from "@/modules/platform/request-body";
import { requireModule } from "@/modules/feature-modules/instance-modules";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, sessionIdentityFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { facilitate, facilitationState } from "@/modules/whiteboards/whiteboard-facilitation";
import { PRIVATE_LIMITS } from "@/modules/whiteboards/whiteboard-private-mode";

type Context = { params: Promise<{ id: string }> };
const noStore = { headers: { "Cache-Control": "no-store" } };

async function signedIn(req: Request) {
  if (req.headers.get("authorization")) throw new HttpError(403, "Nur im Browser verfügbar.");
  const user = await sessionIdentityFromRequest(req);
  if (!user) throw new HttpError(401, "Bitte melde dich an.");
  if (user.twoFactorSetup) throw new HttpError(403, "Bitte richte zuerst die Zwei-Faktor-Anmeldung ein.");
  return user;
}
function error(cause: unknown) {
  if (cause instanceof z.ZodError)
    return Response.json({ error: "Ungültige Eingabe.", details: cause.issues.map((i) => i.message) }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
  );
}

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await signedIn(req);
    const pageId = z.uuid().parse((await params).id);
    return Response.json(await facilitationState(user, pageId), noStore);
  } catch (e) {
    return error(e);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await signedIn(req);
    // Whiteboards switched off for the instance (#386): read-only.
    await requireModule("whiteboards");
    const pageId = z.uuid().parse((await params).id);
    const limit = Math.ceil((PRIVATE_LIMITS.update * 4) / 3) + 4096;
    const text = await readTextLimited(req, limit);
    let body: unknown;
    try {
      body = JSON.parse(text || "{}");
    } catch {
      throw new HttpError(400, "Ungültige Eingabe.");
    }
    return Response.json(await facilitate(user, pageId, body) ?? { ok: true }, noStore);
  } catch (e) {
    return error(e);
  }
});
