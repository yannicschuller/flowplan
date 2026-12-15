// Settings → Benachrichtigungen → Chat-Apps (modules/notifications/messengers.ts): the
// person's connections to Telegram, Gotify, ntfy and Matrix. GET lists them
// (where messages go, "…abcd" of a token – never a token); POST connects,
// changes, removes, switches on again, sends a test message, changes the
// person's choices or makes a Telegram connection link. Signed-in people in
// the browser only; API tokens never (they are about credentials).
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import {
  connectMessenger,
  createTelegramLink,
  enableMessenger,
  messengerOverview,
  removeMessenger,
  setMessengerSettings,
  testMessenger,
} from "@/modules/notifications/messengers";
import type { JsonValue } from "@/modules/shared/json-value";

const noStore = { headers: { "Cache-Control": "no-store" } };

function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, ...noStore });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Aktion fehlgeschlagen." }, { status: cause instanceof HttpError ? cause.status : serverError(cause), ...noStore });
}

async function browserUser() {
  const user = await requireUser();
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  return user;
}

export const GET = withRequestLocale(async () => {
  try {
    return Response.json(await messengerOverview(await browserUser()), noStore);
  } catch (e) {
    return failure(e);
  }
});

const actionSchema = z.object({ action: z.enum(["connect", "remove", "enable", "settings", "test", "link"]) });

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = await browserUser();
    const text = await readTextLimited(req, 10_000);
    const body = JSON.parse(text || "{}") as Record<string, JsonValue | undefined>;
    const { action } = actionSchema.parse(body);
    switch (action) {
      case "connect":
        return Response.json(await connectMessenger(user, body), noStore);
      case "remove":
        return Response.json(await removeMessenger(user, body), noStore);
      case "enable":
        return Response.json(await enableMessenger(user, body), noStore);
      case "settings":
        return Response.json(await setMessengerSettings(user, body), noStore);
      case "test":
        return Response.json(await testMessenger(user, body), noStore);
      case "link":
        return Response.json(await createTelegramLink(user), noStore);
    }
  } catch (e) {
    if (e instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
    return failure(e);
  }
});
