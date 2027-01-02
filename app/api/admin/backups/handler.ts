// Administration → Speicher & Sicherung → the kept scheduled backups
// (lib/backup-catalog.ts, #1390), admins in the browser only.
// GET: every target with its newest copies, the check or restore going on
// (or the last one), the staged restore and whether "Restart now" is
// offered, and the scheduled backup's run going on; `?job=1` without the
// targets (what the page polls). POST { action }:
// verify { target, name }, restore { target, name, confirm } – both start in
// the background and answer 202 at once (409 while one is going on) – and
// restart (after a staged restore). Every step lands in the activity log.
import { serverError } from "@/lib/request-context";
import { z } from "zod";
import { checkOrigin, HttpError, requireUser } from "@/lib/auth";
import { requireAdmin } from "@/lib/permissions";
import { allow } from "@/lib/action-limits";
import { pendingRestore } from "@/lib/instance-backup";
import { instanceSettings } from "@/lib/instance-settings";
import { scheduledBackupRun } from "@/lib/scheduled-backup";
import { backupJobStatus, listBackups, restartAvailable, restartForRestore, startBackupJob } from "@/lib/backup-catalog";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const failure = (e: unknown) => {
  if (e instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, headers });
  if (!(e instanceof HttpError)) console.error("Sicherungen:", (e as Error)?.message);
  return Response.json({ error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." }, { status: e instanceof HttpError ? e.status : serverError(e), headers });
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
const state = async () => ({ job: await backupJobStatus(), pending: pendingRestore(), restart: restartAvailable(), backup: await scheduledBackupRun() });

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
