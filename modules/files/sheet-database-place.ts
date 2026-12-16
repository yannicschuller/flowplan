import { HttpError } from "@/modules/platform/http-error";
import { one } from "@/modules/platform/db";
import { requirePlaintext } from "@/modules/auth/e2ee-server";
import { kindModule, requireModule } from "@/modules/feature-modules/instance-modules";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { requireMember, requirePage, spaceRole } from "@/modules/workspaces/permissions";
import { requireRecordParent } from "@/modules/record-access/record-parent";
import type { StoredFile } from "@/modules/files/file-access";
import type { Identity, Page, Space } from "@/modules/shared/types";

// Whether this person may create a database in the page's space (the
// checks of page.create, modules/api/api.ts, which runs them again).
export async function requireDatabaseRights(user: Identity, page: Page) {
  await requireMember(user, page.workspace_id, "editor");
  // Raw: the whole row as a Space for spaceRole().
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=?", page.space_id, page.workspace_id);
  if (!space || !["editor", "owner"].includes((await spaceRole(user, space)) || "")) throw new HttpError(403, "Kein Zugriff auf Bereich.");
  // The sheet would be read into a space whose content the server must not see.
  await requirePlaintext(page);
  await requireModule(kindModule("database"));
}

// Where the database of a file's sheet goes, if this person may create a
// page there: beside the file's page.
export async function databasePlace(user: Identity, file: StoredFile) {
  if (!file.page_id) throw new HttpError(404, "Seite nicht gefunden.");
  const page = await requirePage(user, file.page_id);
  await requireDatabaseRights(user, page);
  const parentId = page.journal_date ? null : page.parent_id;
  const parentRowId = parentId ? page.parent_row_id || null : null;
  if (parentId) {
    const parent = await requirePage(user, parentId, true);
    await requireUnlocked(user, parent);
    if (parentRowId) await requireRecordParent(user, parent, parentRowId);
  }
  return { page, parentId, parentRowId };
}

// Whether "As database" is offered for this file.
export async function canMakeDatabase(user: Identity, file: StoredFile) {
  if (user.apiScope) return false;
  try {
    await databasePlace(user, file);
    return true;
  } catch (e) {
    if (e instanceof HttpError) return false;
    throw e;
  }
}
