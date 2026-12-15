// The endpoints of an instance move on the OLD instance (modules/admin/instance-move.ts),
// for the new instance only: Authorization: Bearer fpmove_… (the move token
// from Administration → Speicher & Sicherung → Instanz umziehen). No session,
// no cookie: a request from a browser carries no such token, so no other
// site can trigger them.
//   GET  manifest            database snapshot + list of files with SHA-256
//   GET  database?snapshot=  the snapshot (Range: resumable)
//   GET  file/<id>           one upload (Range: resumable)
//   GET  extra/<name>        web-push-keys.json, secrets.key
//   GET  env                 configuration: names and keyed hashes only
//   POST freeze              read-only for the final copy
//   POST finish              the move is done: banner, token used up
import { limitedRequest } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { HttpError } from "@/modules/platform/http-error";
import { authorizeMove, envReport, finishSource, freezeSource, moveManifest, movePath, serveMoveFile, serveMoveUpload, snapshotPath } from "@/modules/admin/instance-move";
import { localCacheMode } from "@/modules/platform/storage";

const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const failure = (cause: unknown) => {
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." }, { status: cause instanceof HttpError ? cause.status : serverError(cause), headers });
};

export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params;
    const what = path.join("/");
    if (what === "manifest") {
      await authorizeMove(req, "manifest");
      return Response.json(await moveManifest(), { headers });
    }
    if (what === "env") {
      const { token } = await authorizeMove(req, "env");
      return Response.json(await envReport(token), { headers });
    }
    if (what === "database") {
      await authorizeMove(req, "file");
      const file = snapshotPath(new URL(req.url).searchParams.get("snapshot") || "");
      if (!file) throw new HttpError(404, "Dieser Datenbankstand ist nicht mehr vorhanden – bitte die Übertragung neu starten.");
      return serveMoveFile(file, req.headers.get("range"));
    }
    if (path.length === 2 && (path[0] === "file" || path[0] === "extra")) {
      await authorizeMove(req, "file");
      if (path[0] === "file" && localCacheMode()) {
        const served = await serveMoveUpload(path[1], req.headers.get("range"));
        if (!served) throw new HttpError(404, "Datei nicht gefunden.");
        return served;
      }
      const file = movePath(path[0], path[1]);
      if (!file) throw new HttpError(404, "Datei nicht gefunden.");
      return serveMoveFile(file, req.headers.get("range"));
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params;
    const what = path.join("/");
    // Bodies are small; a larger or chunked one stops at the limit.
    req = limitedRequest(req, 10_000);
    if (what === "freeze") {
      const { state } = await authorizeMove(req, "freeze");
      return Response.json(await freezeSource(state), { headers });
    }
    if (what === "finish") {
      const { state } = await authorizeMove(req, "finish");
      return Response.json(await finishSource(state, await req.json().catch(() => ({}))), { headers });
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return failure(e);
  }
}
