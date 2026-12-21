import { ZodError } from "zod";
import { checkOrigin, sessionIdentityFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { localeOfRequest, withRequestLocale } from "@/modules/platform/content-locale";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { requireMailClient } from "@/modules/mail/mail-client-config";
import { listMailShares, MAIL_SHARE_MAX_BYTES, mailShareCandidates, mailShareCommand } from "@/modules/mail/mail-shares";
import { serverError } from "@/modules/platform/request-context";
import { readJsonLimited } from "@/modules/platform/request-body";

// Shared mailboxes (docs/specs/mail.md "Shared mailboxes", modules/mail/mail-shares.ts):
// ciphertext and sealed keys only, signed-in browser sessions only, 404
// while the mail client is off.

const headers = { "Cache-Control": "no-store" };
const POST_LIMIT = [120, 60_000] as const;

function failure(e: unknown, req: Request) {
  const status = e instanceof HttpError ? e.status : e instanceof ZodError || e instanceof SyntaxError ? 400 : serverError(e);
  if (status === 500) console.error(e);
  const message = status === 500 ? "Fehler" : e instanceof ZodError || e instanceof SyntaxError ? "Ungültige Anfrage." : (e as Error).message;
  return Response.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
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
    if (new URL(req.url).searchParams.get("candidates") === "1") return Response.json(await mailShareCandidates(user), { headers });
    return Response.json({ shares: await listMailShares(user) }, { headers });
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
    return Response.json(await mailShareCommand(user, body, policy.share), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
