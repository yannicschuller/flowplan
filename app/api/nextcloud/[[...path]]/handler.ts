// Nextcloud embeds in the app (#1274, modules/nextcloud/nextcloud.ts).
//   POST {pageId, rowId?, url, password?}  load the share's file through
//        this server: {src, name, size, mime, view}; `src` is null for a type
//        no viewer shows. Errors carry `code` for the card (password,
//        wrong-password, no-download, missing, folder, too-large, off, failed).
//   GET  /<id>               the loaded file, for the one who loaded it (410 once expired)
//   GET  /<id>/office        its content preview (modules/viewers/office-preview.ts)
//   GET  /<id>/office/image  a picture of that preview
//   GET  /<id>/ink           404: a Nextcloud file carries no annotations
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { keptNextcloudFile, nextcloudFileResponse, NextcloudError, openNextcloudForUser } from "@/modules/nextcloud/nextcloud";
import { officeImageResponse, officePreviewResponse } from "@/modules/viewers/office-preview";

type Context = { params: Promise<{ path?: string[] }> };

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
    if ((await params).path?.length) throw new HttpError(404, "Nicht gefunden.");
    await checkOrigin(req);
    const user = await requireUser();
    return Response.json(await openNextcloudForUser(user, await req.json()), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e);
  }
});

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const [id = "", ...rest] = (await params).path ?? [];
    const entry = keptNextcloudFile(`user:${user.id}`, id);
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
