// The current and earlier names of renamed files (#1143,
// modules/document-model/file-live-names-server.ts) – the editor shows blocks that name a file
// with its current name. Only files this person may read; the others are
// left out and their blocks show what is stored.
//   GET ?ids=<id>,<id>,…   {files: [{id, name, former}]}
import { serverError } from "@/modules/platform/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { FILE_NAMES_MAX, fileNamesFor } from "@/modules/document-model/file-live-names-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ids = z.array(z.uuid()).max(FILE_NAMES_MAX);

export const GET = withRequestLocale(async (req: Request) => {
  try {
    const user = await requireUser();
    const list = ids.parse((new URL(req.url).searchParams.get("ids") || "").split(",").filter(Boolean));
    return NextResponse.json(await fileNamesFor(user, list), { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return NextResponse.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
