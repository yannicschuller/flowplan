// The stored name of an uploaded file and whether this person may rename
// it (#1138, lib/file-rename-server.ts) – the viewers ask before they offer
// "Umbenennen". Renaming itself is the command file.rename.
//   GET  {id, name, mime, canRename, blocked?, canVersion, version?, annotated?}
// canVersion: whether a new version may be uploaded (#1659, lib/file-versions.ts).
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { fileNameState } from "@/lib/file-rename-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = withRequestLocale(async (_req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const fileId = z.uuid().parse((await params).id);
    return NextResponse.json(await fileNameState(user, fileId), { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return NextResponse.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
