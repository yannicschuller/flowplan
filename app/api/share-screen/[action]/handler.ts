import { z } from "zod";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { aliveShare, openShare, startShare, stopShare } from "@/modules/displays/share";
import { DisplayError } from "@/modules/displays/store";
import type { JsonValue } from "@/modules/shared/json-value";

// The page a laptop shares its screen from (#1477, /share-screen/<code>,
// modules/displays/share.ts): no account; the code on the display opens it, then
// the ticket the page got for it. Only from the instance's own page.
//   open   { code }          → { ticket, display, expiresAt }
//   start  { ticket, name }  → { display, room, media }
//   alive  { ticket, room }  → { ok, room, media? }   every 5 s
//   stop   { ticket }
const noStore = { "Cache-Control": "no-store" };
function failure(cause: unknown) {
  const invalid = cause instanceof z.ZodError || cause instanceof SyntaxError;
  if (!(cause instanceof HttpError) && !invalid) console.error(cause);
  const status = cause instanceof HttpError ? cause.status : invalid ? 400 : serverError(cause);
  const error = cause instanceof HttpError ? cause.message : invalid ? "Ungültige Eingabe." : "Aktion fehlgeschlagen.";
  const known = cause instanceof DisplayError ? cause : null;
  return Response.json({ error, ...(known && { code: known.code }) }, { status, headers: { ...noStore, ...(!!known?.retryAfter && { "Retry-After": String(known.retryAfter) }) } });
}

export const POST = withRequestLocale(async (req: Request, { params }: { params: Promise<{ action: string }> }) => {
  try {
    await checkOrigin(req);
    const { action } = await params;
    const body: JsonValue = JSON.parse((await readTextLimited(req, 4_000)) || "{}");
    if (action === "open") return Response.json(await openShare(req.headers, body), { headers: noStore });
    if (action === "start") return Response.json(await startShare(body), { headers: noStore });
    if (action === "alive") return Response.json(await aliveShare(body), { headers: noStore });
    if (action === "stop") return Response.json(await stopShare(body), { headers: noStore });
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failure(e);
  }
});
