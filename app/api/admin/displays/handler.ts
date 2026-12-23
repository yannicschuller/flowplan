// Settings → Instance → Displays (#1473, modules/displays/admin.ts): the paired
// displays and what they show; POST pairs, edits, assigns, sends messages,
// identifies, reloads and removes. Administrators in the browser only; API
// tokens never. No answer carries a token or a pairing secret.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { readTextLimited } from "@/modules/platform/request-body";
import { adminDisplays, displayAdminAction } from "@/modules/displays/admin";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "no-store" } };

function failure(e: unknown) {
  if (e instanceof z.ZodError || e instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, ...noStore });
  if (!(e instanceof HttpError)) console.error(e);
  return Response.json({ error: e instanceof HttpError ? e.message : "Aktion fehlgeschlagen." }, { status: e instanceof HttpError ? e.status : serverError(e), ...noStore });
}

export const GET = withRequestLocale(async () => {
  try {
    return Response.json(await adminDisplays(await requireUser()), noStore);
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    return Response.json(await displayAdminAction(user, req.headers, JSON.parse((await readTextLimited(req, 200_000)) || "{}")), noStore);
  } catch (e) {
    return failure(e);
  }
});
