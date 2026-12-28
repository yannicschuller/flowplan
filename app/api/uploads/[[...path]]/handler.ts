// Uploads in parts (#862, modules/files/chunked-upload.ts): files too large for one
// request behind a proxy's body limit (Cloudflare: 100 MB).
//   POST   /api/uploads                 { purpose, name, size, type, fields, partSize? }
//                                       → { id, partSize, received, size }
//   PUT    /api/uploads/{id}?offset=N   one part, the raw body → { received, size }
//   GET    /api/uploads/{id}            → { id, name, size, received, partSize, purpose }
//   POST   /api/uploads/{id}/complete   { size } → purpose "upload": the answer of
//                                       POST /api/upload; "import": { upload, name, size },
//                                       the id for /api/import/source and /api/import/zip;
//                                       asked again (within a day), the same answer
//   DELETE /api/uploads/{id}            { ok }
// purpose "upload": `fields` are the form fields of POST /api/upload (pageId,
// purpose, spaceId, parentId, rowId, fileId); "import": workspaceId, spaceId
// and target ("source" or "zip"). The limits of the target are checked at
// the start, before anything is sent, and again at the end.
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { cancelUpload, putPart, startUpload, takeUpload, uploadStatus, UPLOAD_PURPOSES } from "@/modules/files/chunked-upload";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { withIdempotency } from "@/modules/platform/idempotency";
import { IDEMPOTENCY_HEADER, isIdempotencyKey } from "@/modules/platform/idempotency-key";
import { incomingDir, sweepIncoming } from "@/modules/files/multipart-stream";
import { readJsonLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { uploadsDir } from "@/modules/platform/storage";
import type { Identity } from "@/modules/shared/types";
import { acceptUpload, checkUploadStart, uploadTooLarge } from "@/modules/databases/upload-request";
import { enforceUserStorage, maxUploadMbFor } from "@/modules/admin/user-limits";

const noStore = { headers: { "Cache-Control": "private, no-store" } };
type Context = { params: Promise<{ path?: string[] }> };

function failure(cause: unknown) {
  if (cause instanceof z.ZodError || cause instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
  );
}

const uploadId = (path: string[] | undefined, length: number) => {
  if (!path || path.length !== length) throw new HttpError(404, "Nicht gefunden.");
  return path[0];
};
const writer = (user: Identity) => {
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
};

// The largest file for a purpose, with its refusal (the same texts as the
// single request), after the rights on the target.
async function limitsFor(user: Identity, purpose: (typeof UPLOAD_PURPOSES)[number], fields: Map<string, string>, file: { size: number; type: string }) {
  if (purpose === "upload") {
    const maxUpload = await maxUploadMbFor(user);
    await checkUploadStart(user, fields, file);
    return { maxBytes: maxUpload * 1024 * 1024, tooLarge: () => uploadTooLarge(maxUpload, user) };
  }
  const upload = await import("@/modules/import-export/importers/upload");
  const limitMb = await upload.importLimitFor(user);
  const { requireSpace } = await import("@/modules/import-export/importers/write");
  const workspaceId = z.uuid().parse(fields.get("workspaceId"));
  const spaceId = z.uuid().parse(fields.get("spaceId"));
  await requireSpace(user, workspaceId, spaceId);
  if (fields.get("target") === "zip") {
    const { requirePlaintextSpace } = await import("@/modules/auth/e2ee-server");
    await requirePlaintextSpace({ id: spaceId });
  }
  return { maxBytes: upload.importLimitBytes(limitMb), tooLarge: () => upload.importTooLarge(limitMb) };
}

const startSchema = z.object({
  purpose: z.enum(UPLOAD_PURPOSES),
  name: z.string().max(1000),
  size: z.number().int().positive(),
  type: z.string().max(200).optional(),
  fields: z.record(z.string(), z.string().max(300)).optional(),
  partSize: z.number().int().positive().optional(),
});

async function handleGET(_req: Request, { params }: Context) {
  try {
    const user = await requireUser();
    return Response.json(await uploadStatus(user.id, uploadId((await params).path, 1)), noStore);
  } catch (e) {
    return failure(e);
  }
}

async function handlePOST(req: Request, { params }: Context) {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    writer(user);
    const { path } = await params;
    // Start: the limits before anything is sent.
    if (!path?.length) {
      const body = startSchema.parse(await readJsonLimited(req, 32_000));
      const fields = new Map(Object.entries(body.fields ?? {}));
      const file = { size: body.size, type: body.type ?? "" };
      const limits = await limitsFor(user, body.purpose, fields, file);
      if (body.size > limits.maxBytes) throw limits.tooLarge();
      return Response.json(
        await startUpload(
          user.id,
          { purpose: body.purpose, name: body.name, size: body.size, type: file.type, fields: body.fields ?? {}, partSize: body.partSize },
          // Two of the largest files at once, e.g. one being retried. A file
          // for the person's storage also needs room next to their other
          // unfinished ones.
          {
            ...limits,
            maxOpenBytes: 2 * limits.maxBytes,
            ...(body.purpose === "upload" && { room: (openBytes: number) => enforceUserStorage(user, body.size + openBytes) }),
          },
        ),
        noStore,
      );
    }
    if (path.length !== 2 || path[1] !== "complete") throw new HttpError(404, "Nicht gefunden.");
    const id = path[0];
    const { size } = z.object({ size: z.number().int().positive() }).parse(await readJsonLimited(req, 4_000));
    const taken = await takeUpload(user.id, id, size);
    const fields = new Map(Object.entries(taken.meta.fields));
    try {
      if (taken.meta.purpose === "import") {
        const { adoptImportUpload } = await import("@/modules/import-export/importers/upload");
        const kept = await adoptImportUpload(user.id, taken.file.path);
        return Response.json({ upload: kept.id, name: taken.meta.name, size: kept.size }, noStore);
      }
      // Next to the stored files, as the single request's temporary file
      // (modules/files/multipart-stream.ts): stored by a link, never copied.
      sweepIncoming(uploadsDir());
      mkdirSync(incomingDir(uploadsDir()), { recursive: true });
      const incoming = resolve(incomingDir(uploadsDir()), `chunked-${randomBytes(12).toString("hex")}`);
      const { moveFile } = await import("@/modules/import-export/importers/upload");
      moveFile(taken.file.path, incoming);
      try {
        return Response.json(await acceptUpload(user, fields, { ...taken.file, path: incoming }), noStore);
      } finally {
        rmSync(incoming, { force: true });
      }
    } finally {
      await taken.discard();
    }
  } catch (e) {
    return failure(e);
  }
}

async function handlePUT(req: Request, { params }: Context) {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    writer(user);
    const id = uploadId((await params).path, 1);
    const raw = new URL(req.url).searchParams.get("offset");
    const offset = raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : -1;
    const length = req.headers.get("content-length");
    return Response.json(await putPart(user.id, id, offset, length && /^\d{1,15}$/.test(length) ? Number(length) : null, req.body), noStore);
  } catch (e) {
    return failure(e);
  }
}

async function handleDELETE(req: Request, { params }: Context) {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    return Response.json(await cancelUpload(user.id, uploadId((await params).path, 1)), noStore);
  } catch (e) {
    return failure(e);
  }
}

export const GET = withRequestLocale(handleGET);
// A completion whose answer was lost is answered again: the upload's own id
// is its key, so whoever asks and however often, there is one file.
const keyed = withIdempotency(handlePOST, { check: checkOrigin });
export const POST = withRequestLocale(async (req: Request, context: Context) => {
  const path = (await context.params).path;
  if (path?.length !== 2 || path[1] !== "complete" || !isIdempotencyKey(path[0])) return await keyed(req, context);
  const headers = new Headers(req.headers);
  headers.set(IDEMPOTENCY_HEADER, path[0]);
  return await keyed(new Request(req, { headers }), context);
});
export const PUT = withRequestLocale(handlePUT);
export const DELETE = withRequestLocale(handleDELETE);
