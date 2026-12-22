import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { checkOrigin, HttpError, sessionIdentityFromRequest } from "@/lib/auth";
import { allow } from "@/lib/action-limits";
import { localeOfRequest, withRequestLocale } from "@/lib/content-locale";
import { localizedMessage } from "@/lib/i18n-errors";
import { requireMailClient } from "@/lib/mail-client-config";
import { listMailShares, MAIL_SHARE_MAX_BYTES, mailShareCandidates, mailShareCommand } from "@/lib/mail-shares";
import { getShareInbox, saveShareInbox } from "@/lib/mail-share-inbox";
import { serverError } from "@/lib/request-context";
import { readJsonLimited } from "@/lib/request-body";

// Shared mailboxes (docs/specs/mail.md "Shared mailboxes", lib/mail-shares.ts)
// and their team inbox (lib/mail-share-inbox.ts):
// ciphertext and sealed keys only, signed-in browser sessions only, 404
// while the mail client is off.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };
const POST_LIMIT = [120, 60_000] as const;

function failure(e: unknown, req: Request) {
  const status = e instanceof HttpError ? e.status : e instanceof ZodError || e instanceof SyntaxError ? 400 : serverError(e);
  if (status === 500) console.error(e);
  const message = status === 500 ? "Fehler" : e instanceof ZodError || e instanceof SyntaxError ? "Ungültige Anfrage." : (e as Error).message;
  return NextResponse.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
}

async function caller(req: Request) {
  const user = await sessionIdentityFromRequest(req);
  const policy = await requireMailClient(user);
  return { user: user!, policy };
}

export const GET = withRequestLocale(handleGET);
async function handleGET(req: Request) {
  try {
    const { user } = await caller(req);
    const params = new URL(req.url).searchParams;
    // The team inbox of one shared mailbox (lib/mail-share-inbox.ts).
    const inbox = params.get("inbox");
    if (inbox) {
      const since = params.get("since");
      return NextResponse.json(await getShareInbox(user, inbox, since && /^\d{1,12}$/.test(since) ? Number(since) : null), { headers });
    }
    if (params.get("candidates") === "1") return NextResponse.json(await mailShareCandidates(user), { headers });
    return NextResponse.json({ shares: await listMailShares(user) }, { headers });
  } catch (e) {
    return failure(e, req);
  }
}

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request) {
  try {
    await checkOrigin(req);
    const { user, policy } = await caller(req);
    if (!allow(`mail-shares:${user.id}`, ...POST_LIMIT)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
    const body = await readJsonLimited(req, MAIL_SHARE_MAX_BYTES + 2_000_000, "Das Postfach ist zu groß.");
    if ((body as { action?: unknown } | null)?.action === "inbox.save") return NextResponse.json(await saveShareInbox(user, body), { headers });
    return NextResponse.json(await mailShareCommand(user, body, policy.share), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
