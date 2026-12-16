// Endpoints of the browser extension (modules/capture/clipper.ts): GET targets lists
// where the person may save, POST save stores a clip. Bearer tokens only
// (scope "clipper" or "write"); CORS answers name browser-extension
// origins only and never allow credentials.
import type { JsonValue } from "@/modules/shared/json-value";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { clipInputError, clipperCors, clipperTargets, clipperUser, saveClip } from "@/modules/capture/clipper";
import { localeOfRequest, withRequestLocale } from "@/modules/platform/content-locale";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { withIdempotency } from "@/modules/platform/idempotency";

const MAX_BODY = 3_000_000;

function answer(req: Request, status: number, body: JsonValue | undefined) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...clipperCors(req.headers.get("origin")) },
  });
}
function failure(req: Request, cause: unknown) {
  // Which field and why, not only "Ungültige Eingabe." (#913).
  if (cause instanceof z.ZodError) cause = clipInputError(cause);
  if (!(cause instanceof HttpError)) console.error(cause);
  const message = cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden.";
  return answer(req, cause instanceof HttpError ? cause.status : serverError(cause), { error: localizedMessage(message, localeOfRequest(req)) });
}

export function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: clipperCors(req.headers.get("origin")) });
}

export const GET = withRequestLocale(async (req: Request, { params }: { params: Promise<{ action: string }> }) => {
  try {
    const { action } = await params;
    if (action !== "targets") throw new HttpError(404, "Nicht gefunden.");
    return answer(req, 200, await clipperTargets(await clipperUser(req.headers)));
  } catch (e) {
    return failure(req, e);
  }
});

export const POST = withRequestLocale(
  withIdempotency(async (req: Request, { params }: { params: Promise<{ action: string }> }) => {
    try {
      const { action } = await params;
      if (action !== "save") throw new HttpError(404, "Nicht gefunden.");
      const user = await clipperUser(req.headers);
      // Not while the instance moves (modules/instance/instance-read-only.ts).
      await refuseWhileReadOnly(req);
      const text = await readTextLimited(req, MAX_BODY, "Die Seite ist zu groß zum Speichern (höchstens 3 MB).");
      return answer(req, 200, await saveClip(user, JSON.parse(text)));
    } catch (e) {
      return failure(req, e instanceof SyntaxError ? new HttpError(400, "Ungültige Eingabe.") : e);
    }
  }, { headers: (req) => clipperCors(req.headers.get("origin")) }),
);
