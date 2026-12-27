// Editing office files (#1664), for the app itself:
//   POST /api/office/open  { fileId, dark?, view? } → where the editor opens
//        and the token it gets (lib/office-sessions.ts). Only with a session.
//   POST /api/office/new   { pageId, kind, name, start?, today? } → a new file in a folder
//   POST /api/office/test  { url? } → what the office server under this
//        address can do; for administrators (lib/office-server.ts)
import { NextResponse } from "next/server";
import { z } from "zod";
import { appUrl, checkOrigin, HttpError, refuseReadToken, requestSessionHash, requireUser } from "@/lib/auth";
import { contentLocale, withRequestLocale } from "@/lib/content-locale";
import { localeTag } from "@/lib/i18n";
import { newOfficeFile } from "@/lib/office-new";
import { checkOfficeServer, OFFICE_TEXTS } from "@/lib/office-server";
import { openOfficeFile } from "@/lib/office-sessions";
import { requireAdmin } from "@/lib/permissions";
import { readJsonLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
      return NextResponse.json(await openOfficeFile(user, requestSessionHash(req), fileId, { origin, language: localeTag(contentLocale()), dark, view }), { headers });
    }
    if (action === "new") return NextResponse.json(await newOfficeFile(user, body), { headers });
    if (action === "test") {
      requireAdmin(user);
      if (user.apiScope) throw new HttpError(403, "Administrator-Gruppe erforderlich.");
      return NextResponse.json(await checkOfficeServer(z.object({ url: z.string().max(500).optional() }).parse(body).url), { headers });
    }
    throw new HttpError(404, OFFICE_TEXTS.off);
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400, headers });
    if (!(e instanceof HttpError)) console.error(e);
    return NextResponse.json({ error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." }, { status: e instanceof HttpError ? e.status : serverError(e), headers });
  }
});
