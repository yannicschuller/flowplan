import { exportEpub } from "@/lib/export-epub";
import { attachment, largeExportRoute, selection } from "@/lib/export-route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A page (?page=<id>, with &children=1 its sub-pages) or a whole space
// (?space=<id>) as an e-book.
export const GET = largeExportRoute("EPUB", async (user, query) => {
  const chosen = selection(query);
  return async (job) => {
    const result = await exportEpub(user, chosen, job);
    return attachment(result.bytes, result.name, result.mime, "epub");
  };
});
