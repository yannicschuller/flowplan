// Nextcloud embeds on published pages and share links (#1274,
// modules/nextcloud/nextcloud.ts): only embeds on the link's pages, with the link's
// password and end date (modules/publishing/share-access.ts).
//   POST {url, password?}    load the share's file (as POST /api/nextcloud)
//   GET  /<id>[/office[/image]]  the loaded file for this link, its preview
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { withShareRequest } from "@/modules/publishing/share-access";
import { keptNextcloudFile, nextcloudFileResponse, NextcloudError } from "@/modules/nextcloud/nextcloud";
import { officeImageResponse, officePreviewResponse } from "@/modules/viewers/office-preview";
import { publicTree } from "@/modules/publishing/publication";
import { recordScope } from "@/modules/publishing/record-share";
import { openNextcloudForShare } from "@/modules/publishing/share-nextcloud";

type Context = { params: Promise<{ token: string; path?: string[] }> };

const failure = (e: Parameters<typeof serverError>[0]) => {
  if (e instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(e instanceof HttpError)) console.error(e);
  return Response.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden.", code: e instanceof NextcloudError ? e.code : undefined },
    { status: e instanceof HttpError ? e.status : serverError(e), headers: { "Cache-Control": "no-store" } },
  );
};

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const { token, path } = await params;
    if (path?.length) throw new HttpError(404, "Nicht gefunden.");
    await checkOrigin(req);
    const body = await req.json();
    return Response.json(await withShareRequest(req, () => openNextcloudForShare(token, body)), { headers: { "Cache-Control": "no-store" } });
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
