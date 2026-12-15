// Administration → Push-Benachrichtigungen (modules/notifications/push-status.ts): the push
// relay in use, its live checks (cached a minute), the Expo fallback, Web
// Push and the deliveries of 24 hours. POST { action: "check" } checks the
// relay and /.well-known/flowplan-push again at once. Administrators in the
// browser only; API tokens never. Rate limited per person; the answer
// carries addresses, codes and key ids – never a token, key or secret.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requireOpsAdmin } from "@/modules/admin/admin-ops";
import { pushStatusFor } from "@/modules/notifications/push-status";

const noStore = { headers: { "Cache-Control": "no-store" } };

function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Aktion fehlgeschlagen." }, { status: cause instanceof HttpError ? cause.status : serverError(cause) });
}

export const GET = withRequestLocale(async () => {
  try {
    return Response.json(await pushStatusFor(await requireUser()), noStore);
  } catch (e) {
    return failure(e);
  }
});

const postSchema = z.object({ action: z.literal("check") });

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = requireOpsAdmin(await requireUser());
    postSchema.parse(await req.json().catch(() => ({})));
    return Response.json(await pushStatusFor(user, { force: true }), noStore);
  } catch (e) {
    return failure(e);
  }
});
