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

const noStore = { headers: { "Cache-Control": "no-store" } };

function failure(cause: unknown) {
  if (cause instanceof z.ZodError || cause instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, ...noStore });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Aktion fehlgeschlagen." }, { status: cause instanceof HttpError ? cause.status : serverError(cause), ...noStore });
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
