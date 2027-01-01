import { serverError } from "@/lib/request-context";
import { after } from "next/server";
import { createWriteStream, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { checkOrigin, HttpError, requireUser } from "@/lib/auth";
import { requireAdmin } from "@/lib/permissions";
import { audit } from "@/lib/db";
import {
  INSTANCE_ARCHIVE_LIMIT,
  PGDUMP_MAGIC,
  cancelRestore,
  instanceBackupStream,
  sealedBackupStream,
  stageDumpRestore,
  stageInstanceRestore,
} from "@/lib/instance-backup";
import { dateFromName, head } from "@/lib/setup-restore";
import { encryptionEnabled, fileIsEncrypted, unsealFile } from "@/lib/encryption";
import { downloadBody } from "@/lib/zip-parts";
import { blockingJob, launchJob } from "@/lib/background-jobs";
import { withIdempotency } from "@/lib/idempotency";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const failure = (e: unknown) => {
  if (!(e instanceof HttpError)) console.error(e);
  return Response.json(
    { error: e instanceof HttpError ? e.message : "Sicherung fehlgeschlagen." },
    { status: e instanceof HttpError ? e.status : serverError(e) },
  );
};
// Download of the whole instance (admins only), streamed. With
// FLOWPLAN_ENCRYPTION_KEY encrypted on the way (flowplan-instanz-….zip.enc).
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    requireAdmin(user);
    const encrypted = encryptionEnabled();
    await audit(user.id, "instance.backup", "", encrypted ? "encrypted" : "");
    const body = await (encrypted ? sealedBackupStream() : instanceBackupStream());
    return new Response(
      downloadBody(body, req.signal),
      {
        headers: {
          "Content-Type": encrypted ? "application/octet-stream" : "application/zip",
          "Content-Disposition": `attachment; filename="flowplan-instanz-${new Date().toISOString().slice(0, 10)}.zip${encrypted ? ".enc" : ""}"`,
          "Cache-Control": "private, no-store",
        },
      },
    );
  } catch (e) {
    return failure(e);
  }
}
// Upload of a backup; it is checked now and applied on the next restart.
// An encrypted one (.zip.enc, .dump.enc) is decrypted first, with the
// current or an earlier key. The whole instance (.zip), or on PostgreSQL a
// scheduled backup (flowplan-….dump, pg_dump): only the database, the
// files stay (lib/instance-backup.ts, stageDumpRestore). The file name
// comes as ?name= (the date of a scheduled backup is in it). ?upload= names
// a file that came in parts instead of the body (/api/uploads, target
// "instance"). background=1 answers at once with a job that decrypts, checks
// and stages it (its state: GET /api/import/source/job): with a large backup
// that outlasts a proxy's timeout.
export const POST = withIdempotency(handlePOST, { check: checkOrigin });
async function handlePOST(req: Request) {
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "tmp");
  const file = resolve(dir, `instance-upload-${randomUUID()}.zip`);
  const plain = `${file}.plain`;
  let discard = () => rmSync(file, { force: true });
  let launched = false;
  try {
    await checkOrigin(req);
    const user = await requireUser();
    requireAdmin(user);
    const query = new URL(req.url).searchParams;
    // The checks of every restore, whichever way the file came.
    const stage = async (path: string) => {
      let zip = path;
      if (fileIsEncrypted(path)) {
        try {
          await unsealFile(path, plain);
        } catch (e) {
          throw new HttpError(400, (e as Error).message);
        }
        zip = plain;
      }
      const summary = head(zip, 5).equals(PGDUMP_MAGIC)
        ? await stageDumpRestore(zip, dateFromName(query.get("name")))
        : await stageInstanceRestore(zip);
      await audit(user.id, "instance.restore.staged", "", JSON.stringify(summary));
      return summary;
    };
    const clean = () => {
      discard();
      rmSync(plain, { force: true });
    };
    const run = async (path: string) => {
      if (query.get("background") !== "1") return Response.json(await stage(path));
      const running = await blockingJob(user, "archive");
      if (running) return Response.json({ error: "Es läuft schon eine Wiederherstellung.", running }, { status: 409 });
      const job = await launchJob(user, "archive", query.get("name") || "Flowplan", () => stage(path).finally(clean), (task) => after(task));
      launched = true;
      return Response.json({ job }, { status: 202 });
    };
    const sent = query.get("upload");
    if (sent) {
      const { discardImportUpload, importUploadFile } = await import("@/lib/importers/upload");
      mkdirSync(dir, { recursive: true });
      const path = await importUploadFile(user.id, sent);
      discard = () => discardImportUpload(user.id, sent);
      return await run(path);
    }
    if (!req.body) throw new HttpError(400, "Sicherung fehlt.");
    mkdirSync(dir, { recursive: true });
    let length = 0;
    const limit = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        length += chunk.length;
        if (length > INSTANCE_ARCHIVE_LIMIT)
          controller.error(new HttpError(413, "Sicherung ist zu groß."));
        else controller.enqueue(chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(req.body.pipeThrough(limit) as never),
      createWriteStream(file, { flags: "wx" }),
    );
    return await run(file);
  } catch (e) {
    return failure(e);
  } finally {
    if (!launched) {
      discard();
      rmSync(plain, { force: true });
    }
  }
}
export async function DELETE(req: Request) {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    requireAdmin(user);
    cancelRestore();
    await audit(user.id, "instance.restore.cancelled", "");
    return Response.json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
