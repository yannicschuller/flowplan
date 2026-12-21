import { ZodError } from "zod";
import { checkOrigin, sessionIdentityFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { localeOfRequest, withRequestLocale } from "@/modules/platform/content-locale";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { mailAi, mailAiInput, MAIL_AI_LIMITS } from "@/modules/mail/mail-ai";
import { requireMailClientAi } from "@/modules/mail/mail-client-config";
import { serverError } from "@/modules/platform/request-context";
import { readJsonLimited } from "@/modules/platform/request-body";


// "KI für Mail" (modules/mail/mail-ai.ts, docs/specs/mail.md): the text of one mail,
// sent by the mail client on a click, through the instance's AI and back.
// Session cookie only (no API tokens), same origin, 404 while the mail
// client is off, 403 while "KI für Mail" is. Nothing of the request or the
// answer is logged or stored here – not even in an error.
// POST /api/mail/ai { action, text, tone?, instructions?, locale } → { text } | { tasks }
const headers = { "Cache-Control": "no-store" };

function failure(cause: unknown, req: Request) {
  const status = cause instanceof HttpError ? (cause.status === 499 ? 400 : cause.status) : cause instanceof ZodError || cause instanceof SyntaxError ? 400 : serverError(cause);
  // Only the kind of failure, never its message: it could quote the mail.
  if (status >= 500) console.error("Mail-KI: Anfrage fehlgeschlagen", (cause instanceof Error ? cause.name : "") || "Error");
  const message = cause instanceof HttpError ? cause.message : status === 400 ? "Ungültige Anfrage." : "Die Anfrage konnte nicht verarbeitet werden.";
  return Response.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
}

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await sessionIdentityFromRequest(req);
    const body = await readJsonLimited(req, (MAIL_AI_LIMITS.text + MAIL_AI_LIMITS.instructions) * 4 + 10_000, "Der Text ist zu lang.");
    await requireMailClientAi(user);
    return Response.json(await mailAi(user, mailAiInput.parse(body), req.signal), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
