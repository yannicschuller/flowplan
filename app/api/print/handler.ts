import { serverError } from "@/modules/platform/request-context";
import { requireUser, checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { PRINT_SNAPSHOT_MAX_BYTES, storePrintSnapshot } from "@/modules/import-export/print-snapshots";
const headers = { "Cache-Control": "private, no-store" };
// Stores a print view (modules/import-export/print-snapshots.ts) and answers with its address.
export async function POST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    if (!req.body) throw new HttpError(400, "Ungültige Eingabe.");
    const reader = req.body.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > PRINT_SNAPSHOT_MAX_BYTES) {
          await reader.cancel();
          throw new HttpError(413, "Anfrage zu groß.");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const html = Buffer.concat(chunks).toString("utf8");
    if (!html.startsWith("<!doctype html>")) throw new HttpError(400, "Ungültige Eingabe.");
    const token = await storePrintSnapshot(user.id, user.name, html);
    return Response.json({ url: `/api/print/${token}` }, { headers });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e), headers },
    );
  }
}
