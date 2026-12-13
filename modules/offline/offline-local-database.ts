// What a database made offline shows (#370), apart from the workspace
// shell: loaded with modules/offline/ui/offline-local-data.ts when such a page opens.
import type { OfflinePageChange } from "./offline-queue";
import type { Row } from "@/modules/shared/types";
import type { CatalogTemplate } from "@/modules/document-model/template-catalog-types";
import { resolveCatalogDates } from "@/modules/shared/catalog-dates";
import { databaseSetup, type Translate } from "@/modules/database-model/database-setup";
import { offlineDatabaseKind } from "./offline-create";

// What a database made offline shows: the fields and views the server
// will create (modules/database-model/database-setup.ts, or the template's) and the
// template's example records under the ids sent along.
export function localDatabase(
  change: OfflinePageChange,
  tr: Translate,
  template?: CatalogTemplate,
): ReturnType<typeof databaseSetup> & { rows: Row[] } {
  const at = new Date(change.at).toISOString();
  if (template && change.starterTemplate) {
    const rows = (template.rows || []).map((row, i) => ({
      id: change.rowIds?.[i] || `${change.pageId}-${i}`,
      page_id: change.pageId,
      cells: resolveCatalogDates(row.cells),
      position: i,
      created_at: at,
      updated_at: at,
      created_by: "",
      updated_by: "",
      version: 1,
      role: "editor" as const,
    }));
    return { fields: template.fields || [], views: template.views || [], settings: template.settings, rows };
  }
  const setup = databaseSetup(offlineDatabaseKind(change.databaseKind), tr);
  return { ...setup, rows: [] };
}
