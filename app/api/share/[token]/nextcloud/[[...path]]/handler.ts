// Nextcloud embeds on published pages and share links (#1274,
// lib/nextcloud.ts): only embeds on the link's pages, with the link's
// password and end date (lib/share-access.ts).
//   POST {url, password?}    load the share's file (as POST /api/nextcloud)
//   GET  /<id>[/office[/image]]  the loaded file for this link, its preview
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkOrigin, HttpError } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { withShareRequest } from "@/lib/share-access";
import { keptNextcloudFile, nextcloudFileResponse, NextcloudError, openNextcloudForShare } from "@/lib/nextcloud";
import { officeImageResponse, officePreviewResponse } from "@/lib/office-preview";
import { publicTree } from "@/lib/publication";
import { recordScope } from "@/lib/record-share";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ token: string; path?: string[] }> };

const failure = (e: unknown) => {
  if (e instanceof z.ZodError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(e instanceof HttpError)) console.error(e);
  return NextResponse.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden.", ...(e instanceof NextcloudError ? { code: e.code } : {}) },
    { status: e instanceof HttpError ? e.status : serverError(e), headers: { "Cache-Control": "no-store" } },
  );
};

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const { token, path } = await params;
    if (path?.length) throw new HttpError(404, "Nicht gefunden.");
    await checkOrigin(req);
    const body = await req.json();
    return NextResponse.json(await withShareRequest(req, () => openNextcloudForShare(token, body)), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e);
  }
});

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const { token, path = [] } = await params;
    // The link must still be open: end date and password hold here too.
    await withShareRequest(req, async () => (await recordScope(token)) ?? (await publicTree(token)));
    const [id = "", ...rest] = path;
    const entry = keptNextcloudFile(`share:${token}`, id);
    const file = { id: `nextcloud-${id}`, name: entry.name, mime: entry.mime };
    const given = { bytes: entry.data, version: id };
    if (!rest.length) return nextcloudFileResponse(entry, req.method);
    if (rest.length === 1 && rest[0] === "office") return await officePreviewResponse(req, file, given);
    if (rest.length === 2 && rest[0] === "office" && rest[1] === "image") return await officeImageResponse(req, file, given);
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failure(e);
  }
});
