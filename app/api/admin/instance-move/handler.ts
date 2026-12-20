// Administration → Speicher & Sicherung → Instanz umziehen (modules/admin/instance-move.ts),
// admins only. GET: both sides of a move. POST { action }:
//   source: prepare (step-up: password or a fresh sign-in), revoke,
//           unfreeze, redirect
//   target: start { url, token, confirm }, resume, preflight, final,
//           apply, cancel
import { readPair } from "@/modules/platform/read-pair";
import { storedObject } from "@/modules/shared/stored-object";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin } from "@/modules/workspaces/permissions";
import { requestLocale } from "@/modules/auth/i18n-server";
import {
  applyIncoming,
  cancelIncoming,
  finalSync,
  moveSourceStatus,
  moveTargetStatus,
  prepareMove,
  preflight,
  requireStepUp,
  resumeIncoming,
  revokeMove,
  setMoveRedirect,
  startIncoming,
  stepUpKind,
  unfreezeSource,
} from "@/modules/admin/instance-move";
import type { JsonValue } from "@/modules/shared/json-value";

const headers = { "Cache-Control": "private, no-store" };
const failure = (cause: unknown) => {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, headers });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." }, { status: cause instanceof HttpError ? cause.status : serverError(cause), headers });
};

export async function GET() {
  try {
    const user = await requireUser();
    requireAdmin(user);
    const source = await moveSourceStatus();
    const [target, stepUp] = await readPair(moveTargetStatus, () => stepUpKind(user));
    return Response.json({ source, target, stepUp }, { headers });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    requireAdmin(user);
    if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
    const body = storedObject.parse((await req.json().catch(() => ({}))));
    const action = z.enum(["prepare", "revoke", "unfreeze", "redirect", "start", "resume", "preflight", "final", "apply", "cancel"]).parse(body.action);
    const reply = (data: JsonValue | undefined) => Response.json(data, { headers });
    switch (action) {
      case "prepare": {
        await requireStepUp(user, req, body.password, await requestLocale());
        // The token is in this answer only.
        return reply({ ...(await prepareMove(user)), source: await moveSourceStatus() });
      }
      case "revoke":
        return reply({ source: await revokeMove(user) });
      case "unfreeze":
        return reply({ source: await unfreezeSource(user) });
      case "redirect":
        return reply({ source: await setMoveRedirect(user, z.boolean().parse(body.on)) });
      case "start":
        return reply({ target: await startIncoming(user, body) });
      case "resume":
        return reply({ target: await resumeIncoming() });
      case "preflight":
        return reply(await preflight());
      case "final":
        return reply({ target: await finalSync(user) });
      case "apply":
        return reply({ ...(await applyIncoming(user)), target: await moveTargetStatus() });
      case "cancel":
        return reply({ target: await cancelIncoming(user) });
    }
  } catch (e) {
    return failure(e);
  }
}
