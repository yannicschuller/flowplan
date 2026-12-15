// Branding (#1127, modules/publishing/branding.ts):
//   GET  /api/branding/<brandingId>/<slot>   a picture (logo, icon, icon-32,
//        icon-180, icon-192, icon-512, icon-maskable, background) – to
//        anyone: it shows before signing in and on public pages
//   POST /api/branding/upload                 multipart: `slot` (logo, icon,
//        background) and `file`, with `workspaceId` (owners: their
//        workspace's logo and icon) or `brandingId` ("instance" or a host
//        profile: administrators in the browser only)
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { readFormData } from "@/modules/platform/request-body";
import { requireBodySize } from "@/modules/files/upload-safety";
import { brandAsset, brandAssetResponse, uploadBranding } from "@/modules/publishing/branding";
import { BRAND_SLOTS } from "@/modules/publishing/brand-images";

function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause), headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params;
    if (path.length !== 2) throw new HttpError(404, "Bild nicht gefunden.");
    return brandAssetResponse(await brandAsset(path[0], path[1]), new URL(req.url).searchParams.get("v"));
  } catch (e) {
    return failure(e);
  }
}
export const HEAD = GET;

export async function POST(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params;
    if (path.length !== 1 || path[0] !== "upload") throw new HttpError(404, "Nicht gefunden.");
    await checkOrigin(req);
    const user = await requireUser();
    if (user.apiScope === "read" || user.apiScope === "clipper") throw new HttpError(403, "Mit diesem Token nicht möglich.");
    requireBodySize(req, BRAND_SLOTS.background.bytes + 100_000, "Höchstens 5 MB.");
    const data = await readFormData(req);
    const file = data.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
    const workspaceId = data.get("workspaceId");
    const brandingId = data.get("brandingId");
    return Response.json(
      await uploadBranding(user, {
        ...(typeof workspaceId === "string" && workspaceId ? { workspaceId } : { brandingId: typeof brandingId === "string" && brandingId ? brandingId : undefined }),
        slot: data.get("slot"),
        bytes: Buffer.from(await file.arrayBuffer()),
      }),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return failure(e);
  }
}
