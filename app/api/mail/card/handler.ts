import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { checkOrigin, HttpError, sessionIdentityFromRequest } from "@/lib/auth";
import { allow } from "@/lib/action-limits";
import { ct, localeOfRequest, withRequestLocale } from "@/lib/content-locale";
import { localizedMessage } from "@/lib/i18n-errors";
import { requireMailClient } from "@/lib/mail-client-config";
import { mailCardAttrs, mailCardHtml } from "@/lib/mail-card";
import { appendHtmlToPage } from "@/lib/mcp";
import { serverError } from "@/lib/request-context";
import { readJsonLimited } from "@/lib/request-body";

// "In Seite einfügen …" of the mail client (docs/specs/mail.md "Mail
// cards"): appends a mail card to a document the person may write to.
// POST /api/mail/card { pageId, card } → { ok, pageId, url }
// Only what the card shows reaches the server (lib/mail-card.ts): subject,
// sender, date, the excerpt the person chose, and the reference's hashes.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };
const LIMIT = [60, 60_000] as const;
const input = z.object({ pageId: z.string().uuid(), card: z.record(z.string(), z.unknown()) }).strict();

function failure(e: unknown, req: Request) {
  const status = e instanceof HttpError ? e.status : e instanceof ZodError || e instanceof SyntaxError ? 400 : serverError(e);
  if (status === 500) console.error(e);
  const message = status === 500 ? "Fehler" : e instanceof ZodError || e instanceof SyntaxError ? "Ungültige Anfrage." : (e as Error).message;
  return NextResponse.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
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
    return NextResponse.json(await appendHtmlToPage(user!, { pageId: body.pageId, html: mailCardHtml(card, { noSubject: ct("(ohne Betreff)", "(no subject)") }) }), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
