// "Restore from a backup" on the setup screen of a new instance
// (modules/admin/setup-restore.ts, #128). Only while no account exists and, with
// FLOWPLAN_SETUP_TOKEN, only with the setup token (header
// X-Flowplan-Setup). Never API tokens.
//   GET                      status of a running or finished restore
//   POST application/octet-stream   an uploaded backup file (streamed to
//                            disk; key in X-Flowplan-Backup-Key, file name in
//                            X-Flowplan-File-Name)
//   POST application/json { action: "probe-sftp" | "s3" | "sftp", … }
import { storedObject } from "@/modules/shared/stored-object";
import { errorMessage } from "@/modules/platform/error-message";
import { serverError } from "@/modules/platform/request-context";
import { createWriteStream, rmSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { clientAddress } from "@/modules/platform/client-address";
import { securityEvent } from "@/modules/auth/security-events";
import { setupAllowed } from "@/modules/auth/local-auth";
import {
  KeyRequired,
  SETUP_RESTORE_LIMIT,
  probeSftp,
  requireSetupRestore,
  restoreUpload,
  sharedSetupRestoreStatus,
  startRemoteRestore,
  uploadTarget,
} from "@/modules/admin/setup-restore";

const headers = { "Cache-Control": "private, no-store" };
const failure = (cause: unknown) => {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, headers });
  // Never the error object itself: it could carry what was entered.
  if (!(cause instanceof HttpError)) console.error("Wiederherstellung beim Einrichten:", errorMessage(cause));
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Wiederherstellung fehlgeschlagen.", ...(cause instanceof KeyRequired && { needsKey: true }) },
    { status: cause instanceof HttpError ? cause.status : serverError(cause), headers },
  );
};

// Who may: the instance has no account yet and the setup token fits. Wrong
// tokens count against the address like sign-up attempts.
async function guard(req: Request) {
  if (req.headers.get("authorization")) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  const address = clientAddress(req.headers);
  if (!allow(`setup-restore:${address}`, 60, 3_600_000)) throw new HttpError(429, "Zu viele Versuche. Bitte in einer Stunde erneut versuchen.");
  const token = req.headers.get("x-flowplan-setup") || "";
  if (!setupAllowed(token)) securityEvent("login.refused", { headers: req.headers, detail: "setup restore without setup token" });
  await requireSetupRestore(token);
}

export async function GET(req: Request) {
  try {
    await guard(req);
    return Response.json(await sharedSetupRestoreStatus(), { headers });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  let upload = "";
  try {
    await checkOrigin(req);
    await guard(req);
    if ((req.headers.get("content-type") || "").startsWith("application/json")) {
      const body = storedObject.parse((await req.json().catch(() => ({}))));
      const action = z.enum(["probe-sftp", "s3", "sftp"]).parse(body.action);
      if (action === "probe-sftp") return Response.json(await probeSftp(body.target), { headers });
      return Response.json({ progress: startRemoteRestore(action, body.target, body.key) }, { headers });
    }
    if (!req.body) throw new HttpError(400, "Sicherung fehlt.");
    const announced = Number(req.headers.get("content-length") || 0);
    if (announced > SETUP_RESTORE_LIMIT) throw new HttpError(413, "Sicherung ist zu groß.");
    upload = uploadTarget();
    let length = 0;
    const limit = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        length += chunk.length;
        if (length > SETUP_RESTORE_LIMIT) controller.error(new HttpError(413, "Sicherung ist zu groß."));
        else controller.enqueue(chunk);
      },
    });
    await pipeline(Readable.from(req.body.pipeThrough(limit)), createWriteStream(upload, { flags: "wx" }));
    if (!length) throw new HttpError(400, "Sicherung fehlt.");
    let name = "";
    try {
      name = decodeURIComponent(req.headers.get("x-flowplan-file-name") || "");
    } catch {}
    const result = await restoreUpload(upload, req.headers.get("x-flowplan-backup-key") || "", name);
    return Response.json({ result }, { headers });
  } catch (e) {
    return failure(e);
  } finally {
    if (upload) rmSync(upload, { force: true });
  }
}
