// The versions of a file (#1659, lib/file-versions.ts), for whoever may
// change it. A new one is an upload: POST /api/upload with purpose
// "version" and fileId. An earlier content: /api/files/<id>?fileVersion=<id>.
//   GET  {id, name, versions: [{id, version, name, mime, size, createdAt,
//        createdBy, annotated, url}], linkedPages, limits: {max, days}}
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { listFileVersions } from "@/lib/file-versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = withRequestLocale(async (_req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const fileId = z.uuid().parse((await params).id);
    return NextResponse.json(await listFileVersions(user, fileId), { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return NextResponse.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
