import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { checkOrigin, HttpError, sessionIdentityFromRequest } from "@/lib/auth";
import { allow } from "@/lib/action-limits";
import { localeOfRequest, withRequestLocale } from "@/lib/content-locale";
import { localizedMessage } from "@/lib/i18n-errors";
import { requireMailClient } from "@/lib/mail-client-config";
import { changeMailFetch, mailFetchInput, mailFetchStatus } from "@/lib/mail-fetch";
import { serverError } from "@/lib/request-context";
import { readJsonLimited } from "@/lib/request-body";

// Mail checked by the server (#1981, lib/mail-fetch.ts): only with the
// session cookie of the person whose account it is, no API tokens, 404 while
// the mail client is off. The sign-in goes in and never comes out.
// GET  /api/mail/fetch  → { accounts: MailFetchStatus[] }
// POST /api/mail/fetch  { action: "on" | "renew", accountId, host, user, password }
//                       { action: "off", accountId }
//                       { action: "attachments", accountId, on, workspaceId? }
//                       → { accounts: MailFetchStatus[] }
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };
// Each one may sign in to a mail server.
const LIMIT = [30, 60_000] as const;

function failure(e: unknown, req: Request) {
  const status = e instanceof HttpError ? e.status : e instanceof ZodError || e instanceof SyntaxError ? 400 : serverError(e);
  if (status === 500) console.error(e);
  const message = status === 500 ? "Fehler" : e instanceof ZodError || e instanceof SyntaxError ? "Ungültige Anfrage." : (e as Error).message;
  return NextResponse.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
}

export const GET = withRequestLocale(handleGET);
async function handleGET(req: Request) {
  try {
    const user = await sessionIdentityFromRequest(req);
    await requireMailClient(user);
    return NextResponse.json({ accounts: await mailFetchStatus(user!.id) }, { headers });
  } catch (e) {
    return failure(e, req);
  }
}

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await sessionIdentityFromRequest(req);
    const policy = await requireMailClient(user);
    if (!allow(`mail-fetch:${user!.id}`, ...LIMIT)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
    const input = mailFetchInput.parse(await readJsonLimited(req, 8192));
    return NextResponse.json({ accounts: await changeMailFetch(user!, policy, input) }, { headers });
  } catch (e) {
    return failure(e, req);
  }
}
