// DELETE /api/files/<id>/versions/<version id>: one earlier version of a
// file, for good (#1659, lib/file-versions.ts); never the current content.
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, checkOrigin, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { deleteFileVersion } from "@/lib/file-versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; versionId: string }> };

export const DELETE = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    const { id, versionId } = await params;
    return NextResponse.json(await deleteFileVersion(user, z.uuid().parse(id), z.uuid().parse(versionId)), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return NextResponse.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
