import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { checkOrigin, HttpError, sessionIdentityFromRequest } from "@/lib/auth";
import { localeOfRequest, withRequestLocale } from "@/lib/content-locale";
import { localizedMessage } from "@/lib/i18n-errors";
import { mailAi, MAIL_AI_LIMITS } from "@/lib/mail-ai";
import { serverError } from "@/lib/request-context";
import { readJsonLimited } from "@/lib/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// "KI für Mail" (lib/mail-ai.ts, docs/specs/mail.md): the text of one mail,
// sent by the mail client on a click, through the instance's AI and back.
// Session cookie only (no API tokens), same origin, 404 while the mail
// client is off, 403 while "KI für Mail" is. Nothing of the request or the
// answer is logged or stored here – not even in an error.
// POST /api/mail/ai { action, text, tone?, instructions?, locale } → { text } | { tasks }
const headers = { "Cache-Control": "no-store" };

function failure(e: unknown, req: Request) {
  const status = e instanceof HttpError ? (e.status === 499 ? 400 : e.status) : e instanceof ZodError || e instanceof SyntaxError ? 400 : serverError(e);
  // Only the kind of failure, never its message: it could quote the mail.
  if (status >= 500) console.error("Mail-KI: Anfrage fehlgeschlagen", (e as Error)?.name || "Error");
  const message = e instanceof HttpError ? e.message : status === 400 ? "Ungültige Anfrage." : "Die Anfrage konnte nicht verarbeitet werden.";
  return NextResponse.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
}

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await sessionIdentityFromRequest(req);
    const body = await readJsonLimited(req, (MAIL_AI_LIMITS.text + MAIL_AI_LIMITS.instructions) * 4 + 10_000, "Der Text ist zu lang.");
    return NextResponse.json(await mailAi(user, body, req.signal), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
