// Which block extensions a published page or shared record shows
// (modules/publishing/ui/public-page.tsx, public-record.tsx); registering and
// the rest of the block extensions: modules/marketplace/plugins.ts.
import { and, eq, ne } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { pluginsTable } from "@/modules/platform/db-schema/plugins";

// Whether published pages may show a plugin's blocks (modules/publishing/publication.ts).
export async function publicPluginIds(workspaceId: string) {
  const p = pluginsTable;
  return new Set(
    (await orm.select({ id: p.id }).from(p).where(and(eq(p.workspace_id, workspaceId), eq(p.enabled, 1), eq(p.public, 1), ne(p.kind, "bundle")))).map((r) => r.id),
  );
}
