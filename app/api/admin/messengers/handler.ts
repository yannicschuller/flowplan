// Administration → Chat-Apps (modules/notifications/messengers.ts): which services people may
// connect, which server addresses they may use, the instance's Telegram bot
// and the deliveries of 24 hours. Administrators in the browser only; API
// tokens never. The answer carries "…abcd" of the bot token, never the token.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requireOpsAdmin } from "@/modules/admin/admin-ops";
import { messengerAdminStatusFresh, removeMessengerBot, saveMessengerAdmin, saveMessengerBot } from "@/modules/notifications/messengers";
import type { JsonValue } from "@/modules/shared/json-value";

const noStore = { headers: { "Cache-Control": "no-store" } };

function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, ...noStore });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Aktion fehlgeschlagen." }, { status: cause instanceof HttpError ? cause.status : serverError(cause), ...noStore });
}

export const GET = withRequestLocale(async () => {
  try {
    requireOpsAdmin(await requireUser());
    return Response.json(await messengerAdminStatusFresh(), noStore);
  } catch (e) {
    return failure(e);
  }
});

const actionSchema = z.object({ action: z.enum(["save", "bot", "bot.remove"]) });

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = requireOpsAdmin(await requireUser());
    const body = (await req.json().catch(() => ({}))) as Record<string, JsonValue | undefined>;
    const { action } = actionSchema.parse(body);
    if (action === "save") return Response.json(await saveMessengerAdmin(user, body), noStore);
    if (action === "bot") return Response.json(await saveMessengerBot(user, body), noStore);
    return Response.json(await removeMessengerBot(user), noStore);
  } catch (e) {
    return failure(e);
  }
});
