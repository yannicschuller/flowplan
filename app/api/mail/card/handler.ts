import { z, ZodError } from "zod";
import { checkOrigin, sessionIdentityFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { ct, localeOfRequest, withRequestLocale } from "@/modules/platform/content-locale";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { requireMailClient } from "@/modules/mail/mail-client-config";
import { mailCardAttrs, mailCardHtml } from "@/modules/document-model/mail-card";
import { appendHtmlToPage } from "@/modules/documents/append-html";
import { serverError } from "@/modules/platform/request-context";
import { errorMessage } from "@/modules/platform/error-message";
import { readJsonLimited } from "@/modules/platform/request-body";

// "In Seite einfügen …" of the mail client (docs/specs/mail.md "Mail
// cards"): appends a mail card to a document the person may write to.
// POST /api/mail/card { pageId, card } → { ok, pageId, url }
// Only what the card shows reaches the server (modules/document-model/mail-card.ts): subject,
// sender, date, the excerpt the person chose, and the reference's hashes.

const headers = { "Cache-Control": "no-store" };
const LIMIT = [60, 60_000] as const;
const input = z.object({ pageId: z.string().uuid(), card: z.record(z.string(), z.unknown()) }).strict();

function failure(cause: unknown, req: Request) {
  const status = cause instanceof HttpError ? cause.status : cause instanceof ZodError || cause instanceof SyntaxError ? 400 : serverError(cause);
  if (status === 500) console.error(cause);
  const message = status === 500 ? "Fehler" : cause instanceof ZodError || cause instanceof SyntaxError ? "Ungültige Anfrage." : (errorMessage(cause) ?? "Fehler");
  return Response.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
}

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await sessionIdentityFromRequest(req);
    await requireMailClient(user);
    if (!allow(`mail-card:${user!.id}`, ...LIMIT)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
    const body = input.parse(await readJsonLimited(req, 16_384));
    const card = mailCardAttrs(body.card);
    if (!card) throw new HttpError(400, "Ungültige Anfrage.");
    return Response.json(await appendHtmlToPage(user!, { pageId: body.pageId, html: mailCardHtml(card, { noSubject: ct("(ohne Betreff)", "(no subject)") }) }), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
