// Administration → Speicher & Sicherung → the kept scheduled backups
// (modules/admin/backup-catalog.ts, #1390), admins in the browser only.
// GET: every target with its newest copies, the check or restore going on
// (or the last one), the staged restore and whether "Restart now" is
// offered; `?job=1` only the job (what the page polls). POST { action }:
// verify { target, name }, restore { target, name, confirm } – both start in
// the background and answer 202 at once (409 while one is going on) – and
// restart (after a staged restore). Every step lands in the activity log.
import { serverError } from "@/modules/platform/request-context";
import { errorMessage } from "@/modules/platform/error-message";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin } from "@/modules/workspaces/permissions";
import { allow } from "@/modules/platform/action-limits";
import { pendingRestore } from "@/modules/admin/instance-backup";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { backupJobStatus, listBackups, restartAvailable, restartForRestore, startBackupJob } from "@/modules/admin/backup-catalog";

const headers = { "Cache-Control": "private, no-store" };
const failure = (cause: unknown) => {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, headers });
  if (!(cause instanceof HttpError)) console.error("Sicherungen:", errorMessage(cause));
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." }, { status: cause instanceof HttpError ? cause.status : serverError(cause), headers });
};
const MINUTE = 60_000;
const limit = (key: string, max: number, windowMs: number) => {
  if (!allow(key, max, windowMs)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
};
async function admin() {
  const user = await requireUser();
  requireAdmin(user);
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (user.demo) throw new HttpError(403, "Im Demo-Modus nicht verfügbar.");
  return user;
}
const state = async () => ({ job: await backupJobStatus(), pending: pendingRestore(), restart: restartAvailable() });

export async function GET(req: Request) {
  try {
    const user = await admin();
    if (new URL(req.url).searchParams.get("job")) return Response.json(await state(), { headers });
    // Each listing signs in to the bucket and the SFTP server.
    limit(`backup-list:${user.id}`, 30, MINUTE);
    return Response.json({ targets: await listBackups(), ...(await state()) }, { headers });
  } catch (e) {
    return failure(e);
  }
}

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("verify"), target: z.enum(["local", "s3", "sftp"]), name: z.string().max(200) }),
  z.object({ action: z.literal("restore"), target: z.enum(["local", "s3", "sftp"]), name: z.string().max(200), confirm: z.string().max(200) }),
  z.object({ action: z.literal("restart") }),
]);

export async function POST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await admin();
    const input = body.parse(await req.json().catch(() => ({})));
    if (input.action === "restart") {
      await restartForRestore(user.id);
      return Response.json({ restarting: true }, { headers });
    }
    limit(`backup-job:${user.id}`, 20, 60 * MINUTE);
    await startBackupJob(user.id, { kind: input.action, target: input.target, name: input.name, confirm: input.action === "restore" ? input.confirm : undefined }, (await instanceSettings()).name || "");
    return Response.json(await state(), { status: 202, headers });
  } catch (e) {
    return failure(e);
  }
}
