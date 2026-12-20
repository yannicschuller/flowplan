// Administration → Speicher & Sicherung → SFTP (modules/admin/sftp-backup.ts, #128),
// admins only. GET: settings (without secrets), the last run, the run going
// on with its progress and the space on the target – what the page polls
// while a run is going on. POST { action }: save, remove, test,
// trust { fingerprint }, space (read it now), run – which starts the backup
// in the background and answers 202 at once (409 while one is going on).
import { readPair } from "@/modules/platform/read-pair";
import { storedObject } from "@/modules/shared/stored-object";
import { errorMessage } from "@/modules/platform/error-message";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin } from "@/modules/workspaces/permissions";
import {
  refreshSftpSpace,
  removeSftpBackup,
  startSftpBackup,
  saveSftpBackup,
  sftpBackupSettings,
  sftpBackupStatus,
  testSftpBackup,
  trustSftpHostKey,
} from "@/modules/admin/sftp-backup";

const headers = { "Cache-Control": "private, no-store" };
const failure = (cause: unknown) => {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, headers });
  // Never the error object itself: it could carry what was entered.
  if (!(cause instanceof HttpError)) console.error("SFTP-Sicherung:", errorMessage(cause));
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." }, { status: cause instanceof HttpError ? cause.status : serverError(cause), headers });
};
const state = async () => ({ settings: await sftpBackupSettings(), status: await sftpBackupStatus() });

export async function GET() {
  try {
    const user = await requireUser();
    requireAdmin(user);
    const [settings, status] = await readPair(sftpBackupSettings, sftpBackupStatus);
    return Response.json({ settings, status }, { headers });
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
    const action = z.enum(["save", "remove", "test", "trust", "space", "run"]).parse(body.action);
    switch (action) {
      case "save":
        await saveSftpBackup(user.id, body.settings);
        return Response.json(await state(), { headers });
      case "remove":
        await removeSftpBackup(user.id);
        return Response.json(await state(), { headers });
      case "test":
        return Response.json({ ...(await state()), test: await testSftpBackup() }, { headers });
      case "trust":
        await trustSftpHostKey(user.id, body.fingerprint);
        return Response.json(await state(), { headers });
      case "space":
        await refreshSftpSpace();
        return Response.json(await state(), { headers });
      case "run": {
        // Goes on without this request (the page may close); the outcome
        // lands in status.last, the progress in status.run.
        await startSftpBackup();
        return Response.json(await state(), { status: 202, headers });
      }
    }
  } catch (e) {
    return failure(e);
  }
}
