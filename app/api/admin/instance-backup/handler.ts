import { webReadable } from "@/modules/platform/web-readable";
import { errorText } from "@/modules/platform/error-message";
import { serverError } from "@/modules/platform/request-context";
import { createWriteStream, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin } from "@/modules/workspaces/permissions";
import { audit } from "@/modules/platform/db";
import {
  INSTANCE_ARCHIVE_LIMIT,
  PGDUMP_MAGIC,
  cancelRestore,
  instanceBackupStream,
  stageDumpRestore,
  stageInstanceRestore,
} from "@/modules/admin/instance-backup";
import { dateFromName, head } from "@/modules/admin/setup-restore";
import { encryptionEnabled, fileIsEncrypted, sealStream, unsealFile } from "@/modules/platform/encryption";
const failure = (cause: unknown) => {
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Sicherung fehlgeschlagen." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
  );
};
// Download of the whole instance (admins only), streamed. With
// FLOWPLAN_ENCRYPTION_KEY encrypted on the way (flowplan-instanz-….zip.enc).
export async function GET() {
  try {
    const user = await requireUser();
    requireAdmin(user);
    const encrypted = encryptionEnabled();
    await audit(user.id, "instance.backup", "", encrypted ? "encrypted" : "");
    const zip = await instanceBackupStream();
    let body: Readable = zip;
    if (encrypted) {
      body = zip.pipe(sealStream());
      zip.once("error", (e) => body.destroy(e));
    }
    return new Response(
      webReadable(body),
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
// files stay (modules/admin/instance-backup.ts, stageDumpRestore). The file name
// comes as ?name= (the date of a scheduled backup is in it).
export async function POST(req: Request) {
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "tmp");
  const file = resolve(dir, `instance-upload-${randomUUID()}.zip`);
  const plain = `${file}.plain`;
  try {
    await checkOrigin(req);
    const user = await requireUser();
    requireAdmin(user);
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
      Readable.from(req.body.pipeThrough(limit)),
      createWriteStream(file, { flags: "wx" }),
    );
    let zip = file;
    if (fileIsEncrypted(file)) {
      try {
        await unsealFile(file, plain);
      } catch (e) {
        throw new HttpError(400, errorText(e));
      }
      zip = plain;
    }
    const summary = head(zip, 5).equals(PGDUMP_MAGIC)
      ? await stageDumpRestore(zip, dateFromName(new URL(req.url).searchParams.get("name")))
      : await stageInstanceRestore(zip);
    await audit(user.id, "instance.restore.staged", "", JSON.stringify(summary));
    return Response.json(summary);
  } catch (e) {
    return failure(e);
  } finally {
    rmSync(file, { force: true });
    rmSync(plain, { force: true });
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
