// POST /api/files/<id>/versions/<version id>/restore {expectedVersion?}: an
// earlier version becomes the current content again, as a new version
// (#1659, lib/file-versions.ts).
import { readTextLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, checkOrigin, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { restoreFileVersion } from "@/lib/file-versions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; versionId: string }> };
// cipher: in an encrypted folder the file's name with the version's type (#1662).
const input = z.object({ expectedVersion: z.number().int().min(1).optional(), cipher: z.string().max(4000).optional() });

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    const { id, versionId } = await params;
    const { expectedVersion, cipher } = input.parse(JSON.parse((await readTextLimited(req, 10_000)) || "{}"));
    return NextResponse.json(await restoreFileVersion(user, z.uuid().parse(id), z.uuid().parse(versionId), expectedVersion, cipher), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return NextResponse.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
