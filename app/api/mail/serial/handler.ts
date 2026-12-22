import { z, ZodError } from "zod";
import { checkOrigin, sessionIdentityFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { localeOfRequest, withRequestLocale } from "@/modules/platform/content-locale";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { serialMailCommand, serialMailHistory, serialMailInput } from "@/modules/mail/serial-mail";
import { serverError } from "@/modules/platform/request-context";
import { errorMessage } from "@/modules/platform/error-message";
import { readJsonLimited } from "@/modules/platform/request-body";

// Serial mail to a database view (#1441, modules/mail/serial-mail.ts,
// docs/specs/mail.md "Serial mail"): the recipients, the unsubscribe links
// and what was sent. The mails themselves go from the browser over the
// person's own SMTP and never reach this server. Signed-in browser sessions
// only; the commands need the mail client and the instance's switch.

const headers = { "Cache-Control": "no-store" };
const POST_LIMIT = [600, 60_000] as const;

function failure(cause: unknown, req: Request) {
  const status = cause instanceof HttpError ? cause.status : cause instanceof ZodError || cause instanceof SyntaxError ? 400 : serverError(cause);
  if (status === 500) console.error(cause);
  const message = status === 500 ? "Fehler" : cause instanceof ZodError || cause instanceof SyntaxError ? "Ungültige Anfrage." : (errorMessage(cause) ?? "Fehler");
  return Response.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
}

// A record's serial mails (its timeline): for anyone who may read it.
export const GET = withRequestLocale(handleGET);
async function handleGET(req: Request) {
  try {
    const user = await sessionIdentityFromRequest(req);
    if (!user) throw new HttpError(401, "Bitte melde dich an.");
    const params = new URL(req.url).searchParams;
    const sends = await serialMailHistory(user, z.uuid().parse(params.get("page")), z.uuid().parse(params.get("row")));
    return Response.json({ sends }, { headers });
  } catch (e) {
    return failure(e, req);
  }
}

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await sessionIdentityFromRequest(req);
    if (user && !allow(`serial-mail-api:${user.id}`, ...POST_LIMIT)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
    return Response.json(await serialMailCommand(user, serialMailInput.parse(await readJsonLimited(req, 64_000))), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
