// The current and earlier names of renamed files (#1143,
// lib/file-live-names-server.ts) – the editor shows blocks that name a file
// with its current name. Only files this person may read; the others are
// left out and their blocks show what is stored.
//   GET ?ids=<id>,<id>,…   {files: [{id, name, former}]}
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { FILE_NAMES_MAX, fileNamesFor } from "@/lib/file-live-names-server";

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
