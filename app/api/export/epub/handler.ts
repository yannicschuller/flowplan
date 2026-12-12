import { exportEpub } from "@/modules/import-export/export-epub";
import { attachment, exportRoute, selection } from "@/modules/import-export/export-route";
// A page (?page=<id>, with &children=1 its sub-pages) or a whole space
// (?space=<id>) as an e-book.
export const GET = exportRoute(async (user, query, job) => {
  const result = await exportEpub(user, selection(query), job);
  return attachment(result.bytes, result.name, result.mime, "epub");
});
