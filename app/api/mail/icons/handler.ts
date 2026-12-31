import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { checkOrigin, HttpError, sessionIdentityFromRequest } from "@/lib/auth";
import { allow } from "@/lib/action-limits";
import { localeOfRequest, withRequestLocale } from "@/lib/content-locale";
import { localizedMessage } from "@/lib/i18n-errors";
import { requireMailClient } from "@/lib/mail-client-config";
import { ICON_BATCH, mailIcons, mailIconsOn } from "@/lib/mail-icons";
import { serverError } from "@/lib/request-context";
import { readJsonLimited } from "@/lib/request-body";

// Website icons beside mail (#1903, lib/mail-icons.ts), for people who
// switched them on for one of their mail accounts.
// POST /api/mail/icons { domains: string[] }
//   → { icons: { [domain]: "data:image/png;base64,…" | null }, pending: string[] }
// A POST, so that no domain stands in an address: those end up in the
// access logs of reverse proxies.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const LIMIT = [60, 60_000] as const;
const input = z.object({ domains: z.array(z.string().min(1).max(253)).min(1).max(ICON_BATCH) }).strict();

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
    const policy = await requireMailClient(user);
    if (!policy.icons) throw new HttpError(403, "Website-Symbole neben Mails sind auf dieser Instanz ausgeschaltet.");
    if (!(await mailIconsOn(user!.id))) throw new HttpError(403, "Website-Symbole neben Mails sind bei dir ausgeschaltet.");
    if (!allow(`mail-icons:${user!.id}`, ...LIMIT)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
    const { domains } = input.parse(await readJsonLimited(req, 16_384));
    return NextResponse.json(await mailIcons(user!.id, domains), { headers });
  } catch (e) {
    return failure(e, req);
  }
}
