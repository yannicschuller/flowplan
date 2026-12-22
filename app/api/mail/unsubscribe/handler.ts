import { ZodError } from "zod";
import { refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { localeOfRequest, withRequestLocale } from "@/modules/platform/content-locale";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { unsubscribe } from "@/modules/mail/serial-mail";
import { serverError } from "@/modules/platform/request-context";
import { readTextLimited } from "@/modules/platform/request-body";

// The unsubscribe link of a serial mail (#1441, modules/mail/serial-mail.ts): no
// sign-in, the token is the key. POST { token } from the page /unsubscribe
// (its button: opening a link changes nothing, mail scanners open links
// too), or the one-click POST of a mail program (RFC 8058: ?token=… with
// the body "List-Unsubscribe=One-Click"). Ticks the record's unsubscribe
// checkbox, so later serial mails skip it.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

function failure(e: unknown, req: Request) {
  const status = e instanceof HttpError ? e.status : e instanceof ZodError || e instanceof SyntaxError ? 400 : serverError(e);
  if (status === 500) console.error(e);
  const message = status === 500 ? "Fehler" : e instanceof ZodError || e instanceof SyntaxError ? "Ungültige Anfrage." : (e as Error).message;
  return Response.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
}

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request) {
  try {
    // Mail programs post from their own servers, without an Origin.
    await refuseWhileReadOnly(req);
    const fromQuery = new URL(req.url).searchParams.get("token");
    const text = await readTextLimited(req, 4096);
    let token = fromQuery || "";
    if (!token && text.trim().startsWith("{")) token = String((JSON.parse(text) as { token?: unknown }).token ?? "");
    return Response.json(await unsubscribe(token), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
