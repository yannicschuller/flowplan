// Editing office files (#1664), for the app itself:
//   POST /api/office/open  { fileId, dark?, view? } → where the editor opens
//        and the token it gets (modules/office/office-sessions.ts). Only with a session.
//   POST /api/office/new   { pageId, kind, name, start?, today? } → a new file in a folder
//   POST /api/office/test  { url? } → what the office server under this
//        address can do; for administrators (modules/office/office-server.ts)
import { z } from "zod";
import { checkOrigin, refuseReadToken, requestSessionHash, requireUser } from "@/modules/auth/auth";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { contentLocale, withRequestLocale } from "@/modules/platform/content-locale";
import { localeTag } from "@/modules/i18n/i18n";
import { newOfficeFile } from "@/modules/folders/office-new";
import { checkOfficeServer } from "@/modules/office/office-server";
import { OFFICE_TEXTS } from "@/modules/instance/office-server-address";
import { openOfficeFile } from "@/modules/office/office-sessions";
import { requireAdmin } from "@/modules/workspaces/permissions";
import { readJsonLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";

type Context = { params: Promise<{ action: string }> };
const headers = { "Cache-Control": "private, no-store" };
const openInput = z.object({ fileId: z.uuid(), dark: z.boolean().optional(), view: z.boolean().optional() });

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    refuseReadToken(user);
    const { action } = await params;
    const body = await readJsonLimited(req, 4096);
    if (action === "open") {
      const { fileId, dark, view } = openInput.parse(body);
      // checkOrigin() has made sure that it is one of the app's own.
      const origin = req.headers.get("origin") || new URL(appUrl()).origin;
      return Response.json(await openOfficeFile(user, requestSessionHash(req), fileId, { origin, language: localeTag(contentLocale()), dark, view }), { headers });
    }
    if (action === "new") return Response.json(await newOfficeFile(user, z.looseObject({}).parse(body)), { headers });
    if (action === "test") {
      requireAdmin(user);
      if (user.apiScope) throw new HttpError(403, "Administrator-Gruppe erforderlich.");
      return Response.json(await checkOfficeServer(z.object({ url: z.string().max(500).optional() }).parse(body).url), { headers });
    }
    throw new HttpError(404, OFFICE_TEXTS.off);
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, headers });
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json({ error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." }, { status: e instanceof HttpError ? e.status : serverError(e), headers });
  }
});
